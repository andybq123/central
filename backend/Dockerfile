FROM python:3.12-slim

WORKDIR /app/backend

# Dependências primeiro (aproveita o cache de camadas do Docker)
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Código do backend e frontend estático (servido pelo próprio FastAPI).
# O contexto de build é a raiz do projeto (ver docker-compose.yml).
COPY backend/ /app/backend
COPY frontend/ /app/frontend

ENV PYTHONUNBUFFERED=1 \
    FRONTEND_DIR=/app/frontend \
    DATABASE_PATH=/app/data/central.db

EXPOSE 8000

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
