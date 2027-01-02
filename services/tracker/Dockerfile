FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       gcc \
       libpq-dev \
    && rm -rf /var/lib/apt/lists/*

COPY services/tracker/requirements.txt ./requirements.txt

RUN pip install --no-cache-dir -r requirements.txt

COPY services/tracker/ ./

EXPOSE 50052

CMD ["sh", "-c", "python manage.py migrate --noinput && python grpc_server.py"]
