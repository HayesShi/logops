ARG NGINX_BASE_IMAGE=ghcr.io/nginx/nginx-unprivileged:1.28-alpine
FROM ${NGINX_BASE_IMAGE}

COPY conf/nginx.conf /etc/logops/nginx.conf
USER nginx
EXPOSE 8080

HEALTHCHECK --interval=5s --timeout=2s --retries=5 CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/healthz"]
ENTRYPOINT ["nginx", "-c", "/etc/logops/nginx.conf", "-g", "daemon off;"]
