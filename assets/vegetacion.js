const apiKey = "AIzaSyAYQFC0N3d5I7M9VXWX0MfLJ3njhDX52_Y";
const rootFolder = "1Dfek-7EZS0RFCxd7dffhiIhCe6CgqBOJ";
const folderType = "application/vnd.google-apps.folder";
const categories = new Map([
  ["arboles en planta", "planta"],
  ["arboles en vista", "vista"],
]);
const imageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "image/bmp"]);

const batchSize = 20;
const more = document.querySelector("#gallery-more");
const search = document.querySelector("#search");
const category = document.querySelector("#category");
const gallery = document.querySelector("#gallery");
const status = document.querySelector("#gallery-status");
const viewer = document.querySelector("#viewer");
const title = document.querySelector("#image-title");
const original = document.querySelector("#original");
const download = document.querySelector("#download");
const imageStatus = document.querySelector("#image-status");

let photos = [];
let matching = [];
let renderedCount = 0;
let currentRequest;
let objectUrl;

const normalize = (value) => value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es");
function displayName(file) {
  const name = file.name.replace(/\.[^.]+$/, "");
  const meye = /^meye_(.+)_s\d+$/i.exec(name);
  if (!meye) return name;

  const species = meye[1].replace(/[-_]+/g, " ");
  return species[0].toLocaleUpperCase("es") + species.slice(1);
}

function driveUrl(path, params) {
  const url = new URL("https://www.googleapis.com/drive/v3/" + path);
  url.search = new URLSearchParams({ key: apiKey, ...params });
  return url;
}

function resourceHeaders(file) {
  return file.resourceKey ? { "X-Goog-Drive-Resource-Keys": file.id + "/" + file.resourceKey } : {};
}

async function listChildren(folder, condition) {
  const files = [];
  let pageToken;

  do {
    const url = driveUrl("files", {
      q: "'" + folder.id + "' in parents and trashed = false and " + condition,
      fields: "nextPageToken,files(id,name,mimeType,thumbnailLink,resourceKey)",
      pageSize: "1000",
    });
    if (pageToken) url.searchParams.set("pageToken", pageToken);

    const response = await fetch(url, { headers: resourceHeaders(folder) });
    if (!response.ok) throw new Error("Drive " + response.status);
    const page = await response.json();
    files.push(...page.files);
    pageToken = page.nextPageToken;
  } while (pageToken);

  return files;
}

function setStatus(message) {
  status.textContent = message;
  status.hidden = !message;
}

function renderGallery() {
  const term = normalize(search.value.trim());
  const selected = category.value;
  matching = photos.filter((file) =>
    (!selected || selected === file.category) && (normalize(displayName(file)).includes(term) || normalize(file.name).includes(term))
  );

  renderedCount = 0;
  gallery.replaceChildren();
  appendBatch();
  setStatus(matching.length ? "" : "No hay imágenes para mostrar.");
}

function appendBatch() {
  const batch = matching.slice(renderedCount, renderedCount + batchSize);
  gallery.append(...batch.map((file, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "photo";

    const picture = document.createElement("img");
    picture.alt = "";
    picture.loading = renderedCount + index < 4 ? "eager" : "lazy";
    picture.decoding = "async";
    if (file.mimeType === "image/png" || !file.thumbnailLink) {
      // Drive thumbnails can flatten PNG transparency onto black.
      picture.src = driveUrl("files/" + encodeURIComponent(file.id), { alt: "media" }).href;
    } else {
      picture.src = file.thumbnailLink;
    }

    const caption = document.createElement("span");
    caption.className = "photo-name";
    caption.textContent = displayName(file);
    button.append(picture, caption);
    button.addEventListener("click", () => openImage(file));
    return button;
  }));
  renderedCount += batch.length;
  more.hidden = renderedCount >= matching.length;
}

more.addEventListener("click", appendBatch);
if ("IntersectionObserver" in window) {
  const observer = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting && !more.hidden) appendBatch();
  }, { rootMargin: "0px 0px 320px 0px" });
  observer.observe(more);
}

function releaseImage() {
  currentRequest?.abort();
  original.removeAttribute("src");
  original.hidden = true;
  download.hidden = true;
  download.removeAttribute("href");
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = undefined;
}

async function openImage(file) {
  releaseImage();
  title.textContent = displayName(file);
  original.alt = title.textContent;
  imageStatus.textContent = "Cargando imagen…";
  viewer.showModal();

  const request = new AbortController();
  currentRequest = request;
  try {
    const url = driveUrl("files/" + encodeURIComponent(file.id), { alt: "media" });
    const response = await fetch(url, {
      headers: resourceHeaders(file),
      signal: request.signal,
    });
    if (!response.ok) throw new Error("Drive " + response.status);
    const blob = await response.blob();
    if (request.signal.aborted) return;

    objectUrl = URL.createObjectURL(blob);
    original.src = objectUrl;
    original.hidden = false;
    download.href = objectUrl;
    download.download = file.name;
    download.hidden = false;
    imageStatus.textContent = "";
  } catch {
    if (!request.signal.aborted) imageStatus.textContent = "No se pudo cargar el original.";
  }
}

viewer.addEventListener("close", releaseImage);

async function loadGallery() {
  if (!apiKey) {
    setStatus("La galería aún no está conectada a Drive.");
    return;
  }

  setStatus("Cargando imágenes…");
  try {
    const folders = await listChildren({ id: rootFolder }, "mimeType = '" + folderType + "'");
    const groups = folders.filter((folder) => categories.has(normalize(folder.name.trim())));
    if (!groups.length) {
      setStatus("No se encontraron las carpetas de Vegetación.");
      return;
    }

    const results = await Promise.all(groups.map(async (folder) => {
      const files = await listChildren(folder, "mimeType contains 'image/'");
      const type = categories.get(normalize(folder.name.trim()));
      return files.filter((file) => imageTypes.has(file.mimeType))
        .map((file) => ({ ...file, category: type }));
    }));
    photos = results.flat().sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }));
    search.addEventListener("input", renderGallery);
    category.addEventListener("change", renderGallery);
    renderGallery();
  } catch {
    setStatus("No se pudo abrir la galería de Drive.");
  }
}

loadGallery();
