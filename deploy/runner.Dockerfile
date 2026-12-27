# Isolated judge runner: compilers + judge package only (no backend code, no secrets, no pip deps)
FROM python:3.11-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/app
RUN apt-get update && apt-get install -y --no-install-recommends g++ gcc libc6-dev && \
    rm -rf /var/lib/apt/lists/*
# Precompiled <bits/stdc++.h> (about 5x faster compiles). GCC picks it up automatically, but only
# when -O2/-std match judge/languages/registry.py; otherwise it silently uses the normal header.
RUN set -e; H=$(echo '#include <bits/stdc++.h>' | g++ -x c++ -M - | grep -o '/[^ ]*/bits/stdc++\.h' | head -1); \
    mkdir "$H.gch"; for s in 17 20; do g++ -O2 -std=c++$s -x c++-header "$H" -o "$H.gch/cpp$s"; done
COPY judge /app/judge
COPY deploy/selftest.py /app/selftest.py
CMD ["python", "-m", "judge.runner_service"]
