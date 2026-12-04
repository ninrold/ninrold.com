const batchSize = 20;
const more = document.querySelector("#gallery-more");
const search = document.querySelector("#search");
const category = document.querySelector("#category");
const gallery = document.querySelector("#gallery");
const status = document.querySelector("#gallery-status");
const viewer = document.querySelector("#viewer");
const title = document.querySelector("#image-title");
const original = document.querySelector("#original");
const originalLink = document.querySelector("#original-link");

const previewFolder = "/assets/vegetacion-previews/";
let photos = [];
let matching = [];
let renderedCount = 0;

const normalize = (value) => value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es");
function displayName(file) {
  const name = file.name.replace(/\.[^.]+$/, "");
  const meye = /^meye_(.+)_s\d+$/i.exec(name);
  if (!meye) return name;

  const species = meye[1].replace(/[-_]+/g, " ");
  return species[0].toLocaleUpperCase("es") + species.slice(1);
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
  gallery.append(...batch.map((file) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "photo";

    const picture = document.createElement("span");
    picture.className = "photo-preview";
    setPreview(picture, file.preview);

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

function setPreview(element, [sheet, column, row]) {
  element.style.backgroundImage = `url("${previewFolder}${sheet}")`;
  element.style.backgroundPosition = `${column * 25}% ${row * 100 / 3}%`;
}

function openImage(file) {
  title.textContent = displayName(file);
  setPreview(original, file.preview);
  originalLink.href = file.url;
  viewer.showModal();
}

async function loadGallery() {
  setStatus("Cargando imágenes…");
  try {
    const response = await fetch(previewFolder + "catalog.json?v=1");
    if (!response.ok) throw new Error("No se pudo cargar el catálogo");
    photos = await response.json();
    photos.sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }));
    search.addEventListener("input", renderGallery);
    category.addEventListener("change", renderGallery);
    renderGallery();
  } catch {
    setStatus("No se pudo abrir la galería.");
  }
}

loadGallery();
