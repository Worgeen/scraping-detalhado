"""Fetch pages with Scrapy. Every request goes through Zyte API, so the sites never see the IP of this computer.

lib/scrapy.mjs starts this script. It reads one JSON job from stdin:
  {urls, site, browser, maxRequests, maxPages, delay}
and prints JSON lines: {"paid": 1} for each request that costs money, one line per page ({url, finalUrl,
httpStatus, html} or {url, kind, detail}), then {"end": ...}. The HTML stays in memory: this script writes no files.
The key comes from the variable ZYTE_API_KEY.
"""

import json
import os
import re
import sys
from collections import defaultdict, deque
from urllib.parse import urlsplit

import scrapy
from scrapy import signals
from scrapy.crawler import CrawlerProcess
from scrapy.exceptions import IgnoreRequest
from scrapy.http import TextResponse
from scrapy.linkextractors import LinkExtractor
from w3lib.url import canonicalize_url
from zyte_api import RequestError, RetryFactory, stop_on_download_error

REFUSED_HTTP = {403, 429, 503}


class AskOnce(RetryFactory):
    """When a site does not let Zyte in, the Zyte client asks up to 4 times. This job does not insist."""

    download_error_stop = stop_on_download_error(max_total=1, max_permanent=1)


ASK_ONCE = AskOnce().build()


def emit(row):
    try:
        sys.stdout.write(json.dumps(row) + "\n")
        sys.stdout.flush()
    except OSError:
        os._exit(1)  # nobody reads the pages any more (the job was closed): stop spending now


def paid(response, request, spider):
    """Zyte charges for each answer with a page, robots.txt too. Failed requests are free."""
    emit({"paid": 1})


def host_of(url):
    return urlsplit(url).netloc.lower().removeprefix("www.")


def page_key(url):
    """The same page with or without www, a final slash or a #fragment is one page."""
    parts = urlsplit(canonicalize_url(url))
    return f"{host_of(url)}{parts.path.rstrip('/')}?{parts.query}"


def folder_of(url):
    """The part of the site that a whole-site job covers: /docs for /docs/ and /docs, /a for /a/page.html."""
    path = urlsplit(url).path
    if re.search(r"/[^/]*\.\w+$", path):
        path = path.rsplit("/", 1)[0]
    return path.rstrip("/")


def visible_words(response):
    text = response.xpath("//body//text()[not(parent::script or parent::style or parent::noscript)]").getall()
    return len(" ".join(text).split())


class PageSpider(scrapy.Spider):
    """One request at a time for each site: the next one starts only when the answer of the last one is here."""

    name = "pages"

    def __init__(self, job, **kwargs):
        super().__init__(**kwargs)
        self.job = job
        self.site = bool(job.get("site"))
        self.queues = defaultdict(deque)
        self.stopped = {}  # host -> (kind, detail): no more requests to this host
        self.sent = 1 if self.site else 0  # a whole-site job also asks for robots.txt
        self.seen = set()
        self.queued = 0
        self.not_visited = 0
        self.links = 0
        for url in job["urls"]:
            self.seen.add(page_key(url))
            self.add(url)
        start = urlsplit(job["urls"][0])
        self.origin = (start.scheme, start.netloc)
        self.scope = (host_of(job["urls"][0]), folder_of(job["urls"][0]))

    @classmethod
    def from_crawler(cls, crawler, *args, **kwargs):
        spider = super().from_crawler(crawler, *args, **kwargs)
        crawler.signals.connect(paid, signal=signals.response_received)
        return spider

    def add(self, url):
        self.queued += 1
        self.queues[host_of(url)].append(url)

    async def start(self):
        for host in list(self.queues):
            for request in self.next_request(host):
                yield request

    def next_request(self, host):
        queue = self.queues[host]
        while queue:
            url = queue.popleft()
            if host in self.stopped:
                kind, detail = self.stopped[host]
                emit({"url": url, "kind": kind, "detail": detail})
            elif self.sent >= self.job["maxRequests"]:
                emit({"url": url, "kind": "budget"})
            else:
                self.sent += 1
                meta = {"page": url, "host": host, "handle_httpstatus_all": True}
                if self.job.get("browser"):
                    meta["zyte_api_automap"] = {"browserHtml": True}
                yield scrapy.Request(url, self.parse, errback=self.failed, dont_filter=True, meta=meta)
                return

    def parse(self, response):
        url, host = response.meta["page"], response.meta["host"]
        kind = (response.headers.get("content-type") or b"text/html").decode("latin-1")
        is_html = isinstance(response, TextResponse) and "html" in kind
        refused = response.status in REFUSED_HTTP and (not is_html or visible_words(response) < 400)
        if refused:
            self.stopped[host] = ("refused", f"the site refused another page (HTTP {response.status})")
        if refused and not is_html:
            emit({"url": url, "kind": "refused", "detail": f"the site refused this page (HTTP {response.status})"})
        elif not is_html:
            emit({"url": url, "kind": "not-html", "detail": kind[:60]})
        else:
            if not refused and self.site and host_of(response.url) == host:
                self.follow_links(response)
            emit({"url": url, "finalUrl": response.url, "httpStatus": response.status, "html": response.text})
        yield from self.next_request(host)

    def follow_links(self, response):
        host, folder = self.scope
        for link in LinkExtractor().extract_links(response):
            parts = urlsplit(canonicalize_url(link.url))
            # With one address for the whole site, robots.txt is asked (and paid) one time.
            url = parts._replace(scheme=self.origin[0], netloc=self.origin[1]).geturl()
            path = parts.path
            if host_of(link.url) != host or not (path == folder or path.startswith(folder + "/")):
                continue
            self.links += 1
            if page_key(url) in self.seen:
                continue
            self.seen.add(page_key(url))
            if self.queued < self.job["maxPages"]:
                self.add(url)
            else:
                self.not_visited += 1

    def failed(self, failure):
        url, host = failure.request.meta["page"], failure.request.meta["host"]
        error = failure.value
        if isinstance(error, IgnoreRequest):
            row = ("robots", "robots.txt of the site does not allow this page")
        elif isinstance(error, RequestError):
            detail = f"{error.status} {error.parsed.type or ''}".strip()
            if error.status in (401, 403):
                row = ("account", detail)
            elif error.status == 451:
                row = self.stopped[host] = ("unsupported", "Zyte does not serve this site")
            elif error.status == 520:
                row = ("refused", "the site did not let Zyte in")
                self.stopped[host] = ("refused", "the site refused another page")
            else:
                row = ("failed", f"Zyte error {detail}")
        else:
            row = ("failed", type(error).__name__)
        emit({"url": url, "kind": row[0], "detail": row[1]})
        yield from self.next_request(host)


def main():
    job = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    settings = {
        "ADDONS": {"scrapy_zyte_api.Addon": 500},
        "ZYTE_API_KEY": os.environ["ZYTE_API_KEY"],
        "ZYTE_API_PRESERVE_DELAY": True,
        "ZYTE_API_RETRY_POLICY": "__main__.ASK_ONCE",
        "DOWNLOAD_HANDLERS": {"data": None, "file": None, "ftp": None, "s3": None},  # these do not go through Zyte
        "ROBOTSTXT_OBEY": bool(job.get("site")),
        "CONCURRENT_REQUESTS": 8,
        "CONCURRENT_REQUESTS_PER_DOMAIN": 1,
        "DOWNLOAD_DELAY": job.get("delay", 1),
        "COOKIES_ENABLED": False,
        "RETRY_ENABLED": False,  # the Zyte client already retries
        "REDIRECT_ENABLED": False,  # Zyte follows the redirects
        "TELNETCONSOLE_ENABLED": False,
        "LOG_LEVEL": "ERROR",
    }
    if os.environ.get("ZYTE_API_URL"):
        settings["ZYTE_API_URL"] = os.environ["ZYTE_API_URL"]
    process = CrawlerProcess(settings)
    crawler = process.create_crawler(PageSpider)
    process.crawl(crawler, job=job)
    process.start()
    spider = crawler.spider
    emit({
        "end": {
            "notVisited": spider.not_visited if spider else 0,
            "links": spider.links if spider else 0,
        }
    })


if __name__ == "__main__":
    main()
