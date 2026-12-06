const batchSize = 20;
const more = document.querySelector("#gallery-more");
const search = document.querySelector("#search");
const category = document.querySelector("#category");
const gallery = document.querySelector("#gallery");
const status = document.querySelector("#gallery-status");
const error = document.querySelector("#gallery-error");
const retry = document.querySelector("#gallery-retry");
const viewer = document.querySelector("#viewer");
const title = document.querySelector("#image-title");
const original = document.querySelector("#original");
const originalLink = document.querySelector("#original-link");

const previewFolder = "/assets/vegetacion-previews/";
let photos = [];
let matching = [];
let renderedCount = 0;
const pendingPreviews = new WeakMap();
const previewObserver = "IntersectionObserver" in window
  ? new IntersectionObserver((entries, observer) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const element = entry.target;
      observer.unobserve(element);
      setPreview(element, pendingPreviews.get(element));
      pendingPreviews.delete(element);
    }
  }, { rootMargin: "160px 0px" })
  : null;

const normalize = (value) => value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es");
function displayName(file) {
  const name = file.name.replace(/\.[^.]+$/, "");
  const meye = /^meye_(.+)_s\d+$/i.exec(name);
  if (!meye) return name;

  const species = meye[1].replace(/[-_]+/g, " ");
  return species[0].toLocaleUpperCase("es") + species.slice(1);
}

function renderGallery() {
  const term = normalize(search.value.trim());
  const selected = category.value;
  matching = photos.filter((file) =>
    (!selected || selected === file.category) && (file.searchText.includes(term))
  );

  renderedCount = 0;
  previewObserver?.disconnect();
  gallery.replaceChildren();
  appendBatch();
  status.classList.toggle("visually-hidden", matching.length > 0);
  status.textContent = matching.length ? `${matching.length} imágenes encontradas.` : "No hay imágenes para mostrar.";
}

function appendBatch() {
  const batch = matching.slice(renderedCount, renderedCount + batchSize);
  gallery.append(...batch.map((file) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "photo";

    const picture = document.createElement("span");
    picture.className = "photo-preview";
    picture.setAttribute("aria-hidden", "true");
    if (previewObserver) {
      pendingPreviews.set(picture, file);
      previewObserver.observe(picture);
    } else {
      setPreview(picture, file);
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

more.addEventListener("click", () => {
  const firstNewIndex = renderedCount;
  appendBatch();
  gallery.children[firstNewIndex]?.focus();
  status.textContent = `Mostrando ${renderedCount} de ${matching.length} imágenes.`;
});

function setPreview(element, file) {
  element.replaceChildren();
  element.style.backgroundImage = "";
  if (!file.preview) {
    const image = document.createElement("img");
    image.alt = "";
    image.className = "drive-thumbnail";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    image.addEventListener("error", () => {
      element.textContent = "Abrir original";
    }, { once: true });
    image.src = `https://drive.google.com/thumbnail?id=${file.id}&sz=w320`;
    element.append(image);
    return;
  }
  const [sheet, column, row] = file.preview;
  element.style.backgroundImage = `url("${previewFolder}${sheet}")`;
  element.style.backgroundPosition = `${column * 25}% ${row * 100 / 3}%`;
}

function openImage(file) {
  title.textContent = displayName(file);
  setPreview(original, file);
  originalLink.href = file.url;
  viewer.showModal();
}

async function loadGallery() {
  const retryFocused = document.activeElement === retry;
  error.hidden = true;
  status.classList.remove("visually-hidden");
  status.textContent = "Cargando imágenes…";
  search.disabled = category.disabled = true;
  try {
    const extra = fetch("/assets/drive-resources.json", { cache: "no-cache" })
      .then((response) => response.ok ? response.json() : [])
      .catch(() => []);
    const response = await fetch(previewFolder + "catalog.json", { cache: "no-cache" });
    if (!response.ok) throw new Error("No se pudo cargar el catálogo");
    photos = (await response.json()).map((file) => {
      const [sheet, column, row] = file.preview;
      const url = new URL(file.url);
      if (url.origin !== "https://drive.google.com" ||
          !/^[a-z0-9-]+\.webp$/i.test(sheet) ||
          !Number.isInteger(column) || column < 0 || column >= 5 ||
          !Number.isInteger(row) || row < 0 || row >= 4) {
        throw new Error("Entrada inválida en el catálogo");
      }
      return { ...file, url: url.href, searchText: normalize(`${displayName(file)} ${file.name}`) };
    });
    const knownIds = new Set(photos.map((file) => new URL(file.url).pathname.split("/")[3]));
    for (const file of await extra) {
      if (!["vista", "planta"].includes(file.vegetation) ||
          !/^[a-z0-9_-]+$/i.test(file.id) || knownIds.has(file.id)) continue;
      photos.push({
        ...file,
        category: file.vegetation,
        url: `https://drive.google.com/file/d/${file.id}/view`,
        searchText: normalize(`${displayName(file)} ${file.name}`)
      });
      knownIds.add(file.id);
    }
    photos.sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }));
    search.disabled = category.disabled = false;
    if (retryFocused) search.focus();
    renderGallery();
  } catch {
    status.classList.add("visually-hidden");
    status.textContent = "No se pudo abrir la galería.";
    error.hidden = false;
    if (retryFocused) retry.focus();
  }
}

search.addEventListener("input", renderGallery);
category.addEventListener("change", renderGallery);
retry.addEventListener("click", loadGallery);
loadGallery();
