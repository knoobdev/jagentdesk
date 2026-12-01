# The "remote computer" for device-agent end-to-end tests: a Linux X11 desktop
# on Xvfb with a window manager, a GTK text editor (mousepad, exposes AT-SPI)
# and xterm. The agent binary is bind-mounted, never baked in.
FROM debian:bookworm-slim
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      xvfb openbox mousepad xterm dbus dbus-x11 at-spi2-core libatk-adaptor libgail-common \
      x11-utils x11-xserver-utils xdotool zenity fonts-dejavu-core ca-certificates procps locales \
  && sed -i 's/# en_US.UTF-8/en_US.UTF-8/' /etc/locale.gen && locale-gen \
  && rm -rf /var/lib/apt/lists/*
ENV LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 DISPLAY=:99 NO_AT_BRIDGE=0 GTK_MODULES=gail:atk-bridge
RUN useradd -m -s /bin/bash owner
COPY session.sh /usr/local/bin/session.sh
RUN chmod +x /usr/local/bin/session.sh
USER owner
WORKDIR /home/owner
CMD ["/usr/local/bin/session.sh"]
