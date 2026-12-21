from pathlib import Path
from textwrap import indent

here = Path(__file__).parent
template = (here.parent / "infra/contact.yaml.in").read_text()
marker = "          # INSERT_CONTACT_HANDLER"
assert template.count(marker) == 1
print(template.replace(marker, indent((here / "index.py").read_text(), " " * 10)))
