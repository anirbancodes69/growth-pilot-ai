# syntax=docker/dockerfile:1
#
# Production reverse proxy: Caddy with its configuration built in, running
# without root. Build from this directory:
#   docker build -t growthpilot/proxy infrastructure/docker/proxy
# See docs/DOCKER_ARCHITECTURE.md §6.

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
# Certificates and state live in volumes, which take their ownership from here.
RUN mkdir -p /data /config && chown -R 1000:1000 /data /config
COPY Caddyfile /etc/caddy/Caddyfile
USER 1000:1000
EXPOSE 8080 8443
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8081/"]
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
