# The Linux "remote computer" for the H.264 live view tests (ADR-0076, A45.15): Xvfb + openbox +
# an xterm that never stops scrolling. OpenH264 is NOT in the image: the test downloads Cisco's
# binary inside the running container (Cisco's terms: the person who runs it downloads it), so
# nothing here redistributes it. ffmpeg is a test-only decoder that checks the stream.
FROM debian:bookworm-slim
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      xvfb openbox xterm x11-utils xdotool dbus dbus-x11 fonts-dejavu-core ca-certificates procps \
      curl bzip2 ffmpeg locales \
  && sed -i 's/# en_US.UTF-8/en_US.UTF-8/' /etc/locale.gen && locale-gen \
  && rm -rf /var/lib/apt/lists/*
ENV LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 DISPLAY=:99
RUN useradd -m -s /bin/bash owner
COPY session.sh /usr/local/bin/session.sh
COPY get-openh264.sh /usr/local/bin/get-openh264.sh
RUN chmod +x /usr/local/bin/session.sh /usr/local/bin/get-openh264.sh
USER owner
WORKDIR /home/owner
CMD ["/usr/local/bin/session.sh"]
