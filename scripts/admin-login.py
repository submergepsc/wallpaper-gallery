"""Open a short-lived, passwordless gallery admin login using local Wrangler access."""

import argparse
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import secrets
import shutil
import subprocess
import threading
import time
import webbrowser

PROJECT = Path(__file__).resolve().parents[1]
SITE = "https://wallpaper.submergepsc.asia"
TICKET_SECONDS = 300


def authorize(ticket):
    wrangler = shutil.which("wrangler")
    if not wrangler:
        raise RuntimeError("找不到 Wrangler，请从已安装 Wrangler 的终端打开。")
    ticket_digest = sha256(ticket.encode("ascii")).hexdigest()
    statement = (
        "INSERT INTO wallpaper_admin_auth (digest, purpose, expires_at) "
        f"VALUES ('{ticket_digest}', 'ticket', unixepoch() + {TICKET_SECONDS})"
    )
    result = subprocess.run(
        [wrangler, "d1", "execute", "WALLPAPER_DB", "--remote", "--command", statement, "--yes"],
        cwd=PROJECT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=45,
    )
    if result.returncode != 0:
        raise RuntimeError("Wrangler 未能创建登录授权，请确认本机 Wrangler 已登录壁纸站所在的 Cloudflare 账户。")


def open_login(ticket, manual):
    served = threading.Event()
    nonce = secrets.token_urlsafe(18)
    page = f"""<!doctype html><html lang="zh-CN">
<head><meta charset="utf-8"><title>壁纸评分管理</title></head>
<body>
<form id="login" method="post" action="{SITE}/api/admin/login">
<input type="hidden" name="ticket" value="{ticket}">
<button type="submit">进入壁纸评分管理</button>
</form>
<script nonce="{nonce}">document.getElementById("login").requestSubmit();</script>
</body></html>""".encode("utf-8")

    class LoginHandler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_GET(self):
            if self.path != "/" or self.headers.get("Host") != host or served.is_set():
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(page)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "origin")
            self.send_header("Content-Security-Policy",
                             f"default-src 'none'; script-src 'nonce-{nonce}'; "
                             f"form-action {SITE}; frame-ancestors 'none'; base-uri 'none'")
            self.end_headers()
            self.wfile.write(page)
            served.set()

    with ThreadingHTTPServer(("127.0.0.1", 0), LoginHandler) as server:
        server.timeout = 0.5
        host = f"127.0.0.1:{server.server_port}"
        local_url = f"http://{host}/"
        print(f"管理员入口 {local_url}", flush=True)
        if not manual:
            webbrowser.open(local_url, new=2)
        deadline = time.monotonic() + TICKET_SECONDS
        while not served.is_set() and time.monotonic() < deadline:
            server.handle_request()
    if not served.is_set():
        raise RuntimeError("登录入口已过期，请重新打开。")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manual", action="store_true", help="Print the local browser address without opening it")
    args = parser.parse_args()
    ticket = secrets.token_hex(32)
    try:
        authorize(ticket)
        open_login(ticket, args.manual)
    except subprocess.TimeoutExpired:
        parser.exit(1, "等待 Wrangler 授权超时，请重试。\n")
    except (OSError, RuntimeError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()

