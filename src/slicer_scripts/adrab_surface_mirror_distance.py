#!/usr/bin/env python
"""
Forwarding entrypoint preserving the CLI path referenced by ImagingPipelineAdapter:
  src/slicer_scripts/adrab_surface_mirror_distance.py

Delegates directly to scripts/slicer/surface_mirror_distance.py without duplicating logic.
"""

import os
import sys

_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from scripts.slicer.surface_mirror_distance import (  # noqa: E402, F401
    run_mirror_distance_in_slicer,
    run_mirror_distance_pipeline,
    compute_surface_mirror_metrics_vtk,
    main,
)

if __name__ == "__main__":
    sys.exit(main())
