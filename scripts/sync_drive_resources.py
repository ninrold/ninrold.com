"""Build the public resource catalog from the anonymous Google Drive folder listing."""

import argparse
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import time
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlsplit, urlunsplit
from urllib.request import urlopen

ROOT_ID = "1Vrf-bIMg17SkPLdte4H4VtKa9XUxYb0g"
VEG_FOLDERS = {
    "1eCqWoGlr-yrIAyT6vlEEOoskQPTT7g0r": "vista",
    "1oTlyhSh9DSO3uupwScrhS2KHihtkLc9g": "planta",
}
DRIVE = "https://drive.google.com"
LINK = re.compile(r"^/(?:drive/folders|file/d|(?:document|spreadsheets|presentation|forms|drawings)/d)/([A-Za-z0-9_-]+)(?:/.*)?$")
CATALOG = Path(__file__).resolve().parents[1] / "assets" / "drive-resources.json"


class FolderListing(HTMLParser):
    def __init__(self):
        super().__init__()
        self.valid = False
        self.entries = []
        self.entry = None
        self.reading_name = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = attrs.get("class", "").split()
        if attrs.get("id") == "flip-contents":
            self.valid = True
        if "flip-entry" in classes:
            self.entry = {"name": "", "url": "", "image": False}
            self.entries.append(self.entry)
        if not self.entry:
            return
        if tag == "a" and not self.entry["url"]:
            self.entry["url"] = attrs.get("href", "")
        if "flip-entry-title" in classes:
            self.reading_name = True
        if tag == "img" and "/16/type/image/" in attrs.get("src", ""):
            self.entry["image"] = True

    def handle_endtag(self, tag):
        if tag == "div":
            self.reading_name = False

    def handle_data(self, data):
        if self.reading_name and self.entry:
            self.entry["name"] += data


def read_folder(folder):
    identifier, path, ancestors = folder
    for attempt in range(3):
        try:
            with urlopen(f"{DRIVE}/embeddedfolderview?id={identifier}", timeout=20) as response:
                parser = FolderListing()
                parser.feed(response.read().decode("utf-8"))
            if not parser.valid:
                raise ValueError(f"Listado público no reconocido: {' / '.join(path) or 'raíz'}")
            return identifier, path, ancestors, parser.entries
        except HTTPError as error:
            if error.code == 404 or error.code == 403 or attempt == 2:
                raise
        except (URLError, TimeoutError, ValueError):
            if attempt == 2:
                raise
        time.sleep(2**attempt)


def inventory():
    folders = deque([(ROOT_ID, [], {ROOT_ID})])
    entries = []
    seen = set()
    legacy = json.loads((CATALOG.parent / "vegetacion-previews" / "catalog.json").read_text())
    legacy_ids = {urlsplit(item["url"]).path.split("/")[3] for item in legacy}
    with ThreadPoolExecutor(max_workers=8) as pool:
        while folders:
            batch = [folders.popleft() for _ in range(min(len(folders), 8))]
            for folder_id, path, ancestors, items in pool.map(read_folder, batch):
                for item in items:
                    url = urlsplit(item["url"])
                    match = LINK.fullmatch(url.path)
                    if (url.scheme != "https" or url.netloc not in {"drive.google.com", "docs.google.com"}
                            or not match or any(key.lower() == "resourcekey" for key in parse_qs(url.query))
                            or not item["name"].strip()):
                        continue
                    identifier = match[1]
                    name = item["name"].strip()
                    if url.path.startswith("/drive/folders/"):
                        if identifier not in ancestors:
                            folders.append((identifier, [*path, name], ancestors | {identifier}))
                        continue
                    category = VEG_FOLDERS.get(folder_id) if item["image"] else None
                    if category and identifier in legacy_ids:
                        continue
                    key = (identifier, tuple(path))
                    if key not in seen:
                        seen.add(key)
                        entry = {"id": identifier, "name": name, "path": path,
                                 "image": item["image"],
                                 "url": urlunsplit((url.scheme, url.netloc, url.path, "", ""))}
                        if category:
                            entry["vegetation"] = category
                        entries.append(entry)
    return sorted(entries, key=lambda item: (item["path"], item["name"], item["id"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=CATALOG)
    args = parser.parse_args()
    entries = inventory()
    content = json.dumps(entries, ensure_ascii=False, separators=(",", ":")) + "\n"
    temporary = args.output.with_suffix(".tmp")
    temporary.write_text(content, encoding="utf-8")
    temporary.replace(args.output)
    print(f"{len(entries)} recursos públicos fuera de las hojas de vegetación")


if __name__ == "__main__":
    main()
