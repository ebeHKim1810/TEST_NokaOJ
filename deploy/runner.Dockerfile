# Isolated judge runner: compilers + judge package only (no backend code, no secrets, no pip deps)
FROM python:3.11-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/app
RUN apt-get update && apt-get install -y --no-install-recommends g++ gcc libc6-dev && \
    rm -rf /var/lib/apt/lists/*
COPY judge /app/judge
COPY deploy/selftest.py /app/selftest.py
CMD ["python", "-m", "judge.runner_service"]
