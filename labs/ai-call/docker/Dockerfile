FROM alpine:3.22
RUN apk add --no-cache asterisk asterisk-srtp asterisk-opus asterisk-sounds-en openssl gettext-envsubst
COPY templates /templates
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
CMD ["/entrypoint.sh"]
