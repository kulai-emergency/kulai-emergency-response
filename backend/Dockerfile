# Optional container image (Render uses its native Python runtime from render.yaml; this is for local runs or
# another host). Same image for both roles:
#   web:     docker run -p 8000:8000 --env-file .env kulai-traffic
#   worker:  docker run --env-file .env kulai-traffic python -m kulai_traffic.worker
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=8000
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY kulai_traffic ./kulai_traffic
COPY data ./data
COPY scripts ./scripts
RUN useradd --create-home --uid 10001 app
USER app
EXPOSE 8000
HEALTHCHECK --interval=60s --timeout=10s CMD python -c "import urllib.request,os;urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\",\"8000\")}/healthz',timeout=5)"
CMD ["sh", "-c", "uvicorn kulai_traffic.api:app --host 0.0.0.0 --port ${PORT}"]
