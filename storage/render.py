"""Emit a self-contained CloudFormation template with the tested Lambda source."""
from pathlib import Path
from textwrap import indent

here = Path(__file__).parent
template = (here.parent / "infra/storage.yaml.in").read_text()
source = (here / "index.py").read_text()
marker = "          # INSERT_STORAGE_HANDLER"
assert template.count(marker) == 1
print(template.replace(marker, indent(source, " " * 10)))
