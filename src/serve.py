#!/usr/bin/env python3
"""
Lightweight zero-dependency dev server for Livne House 3D.
Mirrors Vite's publicDir behavior:
  - /world/* -> public/world/*
  - /plans/* -> public/plans/*
  - /*       -> project root/*
Sets proper ES module MIME types and no-cache headers for live development & verification.
"""
import argparse
import http.server
import mimetypes
import os
import posixpath
import sys
import urllib.parse

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PUBLIC_DIR = os.path.join(ROOT_DIR, "public")

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("application/json", ".json")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/png", ".png")
mimetypes.add_type("image/jpeg", ".jpg")
mimetypes.add_type("image/svg+xml", ".svg")


class HouseDevHandler(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path: str) -> str:
        parsed = urllib.parse.urlsplit(path).path
        clean = posixpath.normpath(urllib.parse.unquote(parsed))
        parts = [p for p in clean.split("/") if p and p not in (".", "..")]

        # Serve from public/ first if file exists there (Vite publicDir convention)
        public_candidate = os.path.join(PUBLIC_DIR, *parts) if parts else PUBLIC_DIR
        if parts and os.path.isfile(public_candidate):
            return public_candidate

        # Otherwise serve from project root
        root_candidate = os.path.join(ROOT_DIR, *parts) if parts else ROOT_DIR
        return root_candidate

    def copyfile(self, source, outputfile) -> None:
        try:
            super().copyfile(source, outputfile)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        self.send_header("Access-Control-Allow-Origin", "*")
        super().end_headers()

    def log_message(self, format: str, *args) -> None:
        # Keep stdout clean for automated tooling
        pass


class ReusableTCPServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True
    block_on_close = False
    request_queue_size = 128

    def handle_error(self, request, client_address) -> None:
        # Ignore benign client disconnects (e.g. cancelled browser fetches)
        _, exc_value, _ = sys.exc_info()
        if isinstance(exc_value, (BrokenPipeError, ConnectionResetError, ConnectionAbortedError)):
            return
        super().handle_error(request, client_address)


def main() -> None:
    parser = argparse.ArgumentParser(description="Livne House 3D local dev server")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host")
    parser.add_argument("--port", type=int, default=5173, help="Bind port")
    args = parser.parse_args()

    with ReusableTCPServer((args.host, args.port), HouseDevHandler) as httpd:
        print(f"Livne House 3D server running at http://{args.host}:{args.port}/", flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
