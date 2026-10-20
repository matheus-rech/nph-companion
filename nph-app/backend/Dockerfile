FROM python:3.11-slim
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY nph_backend ./nph_backend
ENV NPH_DATA_DIR=/data
VOLUME ["/data"]
EXPOSE 8000
CMD ["uvicorn", "nph_backend.main:app", "--host", "0.0.0.0", "--port", "8000"]
