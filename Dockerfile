ARG NGINX_BASE_IMAGE
FROM ${NGINX_BASE_IMAGE} AS prepare
ARG APP_PORT
COPY conf/nginx.conf /tmp/template
RUN sed "s/@PORT@/$APP_PORT/g; /^[[:space:]]*#/d" /tmp/template > /tmp/site.conf \
    && nginx -t -c /tmp/site.conf

FROM ${NGINX_BASE_IMAGE}
ARG APP_PORT
ENV APP_PORT=$APP_PORT
COPY --from=prepare /tmp/site.conf /etc/logops/nginx.conf
USER nginx
EXPOSE $APP_PORT
HEALTHCHECK --interval=5s --timeout=2s --retries=5 CMD wget -qO /dev/null "http://127.0.0.1:$APP_PORT/healthz"
ENTRYPOINT ["nginx", "-c", "/etc/logops/nginx.conf", "-g", "daemon off;"]
