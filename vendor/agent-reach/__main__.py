"""Local runner for the pinned Agent Reach public channels. No CLI, browser or config."""
import json
import sys
import urllib.error
import urllib.request

from agent_reach import __version__
from agent_reach.channels.github import GitHubChannel
from agent_reach.channels.web import WebChannel
from agent_reach.runtime.result import ReachError, NOT_FOUND
from agent_reach.runtime.run import http_request


class StopRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


# Use only direct connections to the three fixed providers, without OS proxy credentials.
urllib.request.install_opener(
    urllib.request.build_opener(urllib.request.ProxyHandler({}), StopRedirect())
)


def anonymous_get(path, timeout, accept="application/vnd.github+json"):
    try:
        return http_request(
            "https://api.github.com" + path, timeout=timeout,
            headers={"Accept": accept, "User-Agent": "PKB-Agent/0.3 (Agent-Reach)"},
            max_bytes=2_000_000,
        )
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            raise ReachError(NOT_FOUND, "Not found") from None
        raise


def run(p):
    op, value, limit = p["op"], p["value"], p["limit"]
    if op == "github_search":
        return GitHubChannel._search(anonymous_get, value, limit, 16)
    if op == "github_read":
        return GitHubChannel._read(anonymous_get, value, 18)
    if op == "web_search":
        return WebChannel()._exa_search(query=value, limit=limit, timeout=16)
    if op == "web_read":
        return WebChannel()._jina_read(target=value, timeout=16)
    raise ValueError()


def main():
    request = json.load(sys.stdin)
    if request == {"op": "version"}:
        return {"version": __version__}
    try:
        items = run(request)
        keys = ("title", "url", "author", "published_at", "text")
        return {"items": [{k: str(x.get(k) or "")[:9000] for k in keys} for x in items]}
    except urllib.error.HTTPError as exc:
        if exc.code == 429 or exc.headers.get("X-RateLimit-Remaining") == "0":
            return {"error": "RATE_LIMITED"}
        return {"error": "NOT_FOUND" if exc.code == 404 else "PLATFORM_BLOCKED"}
    except ReachError as exc:
        if "HTTP 429" in str(exc):
            return {"error": "RATE_LIMITED"}
        return {"error": exc.code}
    except TimeoutError:
        return {"error": "TIMEOUT"}
    except Exception:
        return {"error": "UPSTREAM_BROKEN"}


if __name__ == "__main__":
    print(json.dumps(main(), ensure_ascii=False))

