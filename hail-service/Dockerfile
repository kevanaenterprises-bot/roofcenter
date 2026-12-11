# Hail swath service for Dent Center — see server.py. Built by Railway from this folder (root directory: hail-service).
# ecCodes is ECMWF's GRIB2 reader (handles the PNG packing NOAA's MRMS files use). The pip package ships the library
# itself (binary wheel), so nothing has to be found on the system. The last line fails the build if it can't load.
FROM python:3.12-slim
RUN pip install --no-cache-dir "eccodes>=2.37" numpy \
 && python3 -c "import eccodes; print('ecCodes', eccodes.codes_get_api_version())"
WORKDIR /app
COPY server.py swath.py closeup.py level2.py ./
ENV PORT=8080 PYTHONUNBUFFERED=1
EXPOSE 8080
CMD ["python3", "server.py"]
