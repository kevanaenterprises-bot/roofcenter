# OCR service for Dent Center — see server.py. Built by Railway from this folder (root directory: ocr-service).
FROM jbarlow83/ocrmypdf-alpine
COPY server.py /app/ocr-server.py
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["python3", "/app/ocr-server.py"]
