"""OCR service for Roof Center: scanned PDF in, the same PDF with a hidden text layer out (OCRmyPDF + Tesseract).

Runs as its own Railway service next to the app and is reached over Railway's private network only
(http://ocr.railway.internal:8080) — it has no public domain. OCR_TOKEN, when set, must be sent as
"Authorization: Bearer <token>".

  POST /ocr     body: the PDF            → 200 the OCR'd PDF · 400 not a PDF · 422 OCRmyPDF failed
  GET  /health                           → 200 "ok"

Settings match what was tested on the shop's scans: pages rendered at 300 dpi, Tesseract page segmentation 6
(a uniform block of text — keeps estimate table rows together), deskew, and the "sandwich" renderer (Tesseract's
own text layer). Pages that already have text are left alone. One job at a time, so memory stays small.
"""
import os
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import socket

PORT = int(os.environ.get("PORT", "8080"))
TOKEN = os.environ.get("OCR_TOKEN", "").strip()
MAX_BYTES = 40 * 1024 * 1024
TIMEOUT = int(os.environ.get("OCR_TIMEOUT", "280"))
ONE_AT_A_TIME = threading.Semaphore(1)

OCR_ARGS = [
    "ocrmypdf", "--skip-text", "--deskew", "--oversample", "300",
    "--pdf-renderer", "sandwich", "--tesseract-pagesegmode", "6",
    "-l", "eng", "--optimize", "0", "--output-type", "pdf", "--jobs", "2",
]


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, body, ctype="text/plain"):
        data = body if isinstance(body, bytes) else body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            return self._send(200, "ok")
        return self._send(404, "not found")

    def do_POST(self):
        if self.path != "/ocr":
            return self._send(404, "not found")
        if TOKEN and self.headers.get("Authorization", "") != f"Bearer {TOKEN}":
            return self._send(401, "wrong token")
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BYTES:
            return self._send(400, "send a PDF up to 40 MB")
        body = self.rfile.read(length)
        if not body.startswith(b"%PDF-"):
            return self._send(400, "not a PDF")
        with ONE_AT_A_TIME, tempfile.TemporaryDirectory() as tmp:
            src, out = os.path.join(tmp, "in.pdf"), os.path.join(tmp, "out.pdf")
            with open(src, "wb") as f:
                f.write(body)
            try:
                p = subprocess.run(OCR_ARGS + [src, out], capture_output=True, timeout=TIMEOUT)
            except subprocess.TimeoutExpired:
                return self._send(422, "OCR took too long")
            if p.returncode != 0 or not os.path.exists(out):
                return self._send(422, "OCR failed: " + p.stderr.decode(errors="replace")[-600:])
            with open(out, "rb") as f:
                return self._send(200, f.read(), "application/pdf")

    def log_message(self, fmt, *args):  # one short line per request
        print("%s %s" % (self.address_string(), fmt % args), flush=True)


class DualStackServer(ThreadingHTTPServer):
    # Railway's private network is IPv6: listen on :: (which also takes IPv4 where the OS allows)
    address_family = socket.AF_INET6

    def server_bind(self):
        try:
            self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        except OSError:
            pass
        super().server_bind()


if __name__ == "__main__":
    try:
        server = DualStackServer(("::", PORT), Handler)
        print(f"OCR service listening on [::]:{PORT}", flush=True)
    except OSError:  # no IPv6 on this machine
        server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
        print(f"OCR service listening on 0.0.0.0:{PORT}", flush=True)
    server.serve_forever()
