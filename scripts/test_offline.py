"""Run local unittest suites with isolated persistence and a mock LLM."""
import argparse
import os
from pathlib import Path
import sys
import tempfile
import unittest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--broad", action="store_true",
                        help="Include legacy and semantic cases. Excludes live Ollama tests.")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    os.chdir(root)
    sys.path.insert(0, str(root))
    sys.path.insert(0, str(root / "tests"))
    with tempfile.TemporaryDirectory() as temp:
        os.environ.update(ZAIRA_DATA_DIR=temp, TEST_MOCK_LLM="1", PYTHON_DOTENV_DISABLED="1")
        loader = unittest.defaultTestLoader
        if args.broad:
            modules = [p.stem for p in sorted((root / "tests").glob("test_*.py"))
                       if p.stem != "test_ollama_integration"]
        else:
            modules = ["test_local_integrity", "test_video_analysis_pipeline"]
        suite = loader.loadTestsFromNames(modules)
        result = unittest.TextTestRunner(verbosity=2).run(suite)
        return int(not result.wasSuccessful())


if __name__ == "__main__":
    sys.exit(main())
