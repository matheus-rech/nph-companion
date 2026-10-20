import os
import sys
import tempfile
from pathlib import Path

os.environ.setdefault("NPH_DATA_DIR", tempfile.mkdtemp(prefix="nph-test-"))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
