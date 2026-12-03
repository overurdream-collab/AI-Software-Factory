FROM ubuntu:24.04
ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get update -qq && apt-get install -y --no-install-recommends ca-certificates curl git unzip xz-utils zip libglu1-mesa libgtk-3-0 libasound2t64 python3 && rm -rf /var/lib/apt/lists/*
RUN git clone --quiet --depth=1 --branch 3.44.6 https://github.com/flutter/flutter.git /opt/flutter && test "$(git -C /opt/flutter rev-parse HEAD)" = ee80f08bbf97172ec030b8751ceab557177a34a6
RUN mkdir -p /work /fixture /home/frontend /opt/flutter-cache && chown -R 65534:65534 /opt/flutter /opt/flutter-cache /home/frontend
ENV PATH="/opt/flutter/bin:${PATH}" HOME=/home/frontend PUB_CACHE=/opt/flutter-cache FLUTTER_SUPPRESS_ANALYTICS=true CI=true
COPY --chown=65534:65534 pubspec.yaml verify.sh verify_test.dart /fixture/
USER 65534:65534
RUN flutter config --no-analytics && flutter precache --linux && mkdir -p /home/frontend/prewarm && cp /fixture/pubspec.yaml /home/frontend/prewarm/ && cd /home/frontend/prewarm && flutter pub get
