FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY service.py train_forecast.py audit_dataset.py ./
COPY artifacts/ ./artifacts/
ENV ML_HOST=0.0.0.0
ENV ML_PORT=8001
EXPOSE 8001
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8001/health')" || exit 1
CMD ["python", "-m", "uvicorn", "service:app", "--host", "0.0.0.0", "--port", "8001"]
