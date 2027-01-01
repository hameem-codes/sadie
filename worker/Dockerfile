# ADRAB / SADIE — Headless 3D Slicer Worker Container
# Provides an isolated, non-root Linux 3D Slicer 5.12.4 + Xvfb runtime
# so CT/CBCT inspection, provisional bone segmentation, and ICP mirror
# distance computation run without requiring 3D Slicer on user machines.

FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SLICER_PATH=/opt/slicer/Slicer \
    PYTHONPATH=/app

# Minimal Xvfb + OpenGL + Qt runtime libraries required by headless 3D Slicer
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    python3 \
    python3-pip \
    xvfb \
    xauth \
    xz-utils \
    bzip2 \
    libgl1 \
    libglu1-mesa \
    libegl1 \
    libopengl0 \
    libglib2.0-0 \
    libpulse0 \
    libnss3 \
    libdbus-1-3 \
    libfontconfig1 \
    libsm6 \
    libxext6 \
    libxrender1 \
    libxcomposite1 \
    libxcursor1 \
    libxdamage1 \
    libxi6 \
    libxtst6 \
    libxkbcommon-x11-0 \
    libxcb-icccm4 \
    libxcb-image0 \
    libxcb-keysyms1 \
    libxcb-randr0 \
    libxcb-render-util0 \
    libxcb-shape0 \
    libxcb-xinerama0 \
    libxcb-xfixes0 \
    && rm -rf /var/lib/apt/lists/*

# Download and SHA-512 verify official 3D Slicer 5.12.4 Linux amd64 release
ARG SLICER_DOWNLOAD_URL=https://download.slicer.org/bitstream/6aa1beb7ce9de556d3010204
ARG SLICER_TAR_SHA512=ac76c5061a8fff20d4e59732855f74360930fd4891450085bcbc6a8eb1a1f4ade9a1ca4fc633142661b714dbe8c4604306079f9546e52053faa5e6f99410cf76

RUN mkdir -p /opt/slicer \
    && curl -fsSL "${SLICER_DOWNLOAD_URL}" -o /tmp/slicer.tar \
    && echo "${SLICER_TAR_SHA512}  /tmp/slicer.tar" | sha512sum -c - \
    && tar -xf /tmp/slicer.tar -C /opt/slicer --strip-components=1 \
    && rm -f /tmp/slicer.tar

# Install any additional Qt/Slicer runtime libraries and verify zero missing shared libs (post-extraction so Slicer cache stays warm)
RUN apt-get update && apt-get install -y --no-install-recommends \
    libpcre2-16-0 \
    libdouble-conversion3 \
    libxcb-cursor0 \
    libasound2t64 \
    libpulse-mainloop-glib0 \
    && rm -rf /var/lib/apt/lists/* \
    && /opt/slicer/Slicer --launcher-no-splash --launch ldd /opt/slicer/bin/SlicerApp-real | grep -E "not found" && exit 1 || true

# Install schema validation inside both host python3 and Slicer's Python environment
RUN python3 -m pip install --no-cache-dir --break-system-packages jsonschema>=4.23.0 \
    && /opt/slicer/bin/PythonSlicer -m pip install --no-cache-dir jsonschema>=4.23.0

WORKDIR /app

# Copy only scanner scripts, schema contracts, adapter, and worker runtime (never .env or secrets)
COPY schemas/ ./schemas/
COPY scripts/slicer/ ./scripts/slicer/
COPY src/imaging_pipeline_adapter.py ./src/imaging_pipeline_adapter.py
COPY src/slicer_scripts/ ./src/slicer_scripts/
COPY worker/ ./worker/

RUN sed -i 's/\r$//' /app/worker/entrypoint.sh \
    && chmod +x /app/worker/entrypoint.sh \
    && useradd -m -u 10001 -s /bin/bash sadie \
    && mkdir -p /data/output /tmp/.X11-unix \
    && chmod 1777 /tmp/.X11-unix \
    && chown -R sadie:sadie /app /data

USER sadie

ENTRYPOINT ["/app/worker/entrypoint.sh"]
CMD ["python3", "/app/worker/run_scan_job.py", "--check-environment"]
