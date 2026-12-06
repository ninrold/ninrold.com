const section = document.querySelector("[data-drive-path]");
const filterForm = section.querySelector("form");
const search = section.querySelector("input");
const category = section.querySelector("select");
const results = section.querySelector(".drive-results");
const status = section.querySelector("[role=status]");
const more = section.querySelector(".gallery-more");
const normalize = (value) => value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es");
const key = (value) => normalize(value).trim().replace(/[\s_]+/g, "-");
const collator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });
const prefix = section.dataset.drivePath.split("/").filter(Boolean);
const exclude = new Set((section.dataset.driveExclude || "").split(","));
const batchSize = 24;
let files = [];
let filtered = [];
let next = 0;

function renderCard(file) {
  const link = document.createElement("a");
  link.className = "drive-card";
  link.href = file.url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  if (file.image) {
    const preview = document.createElement("span");
    preview.className = "drive-photo";
    const image = document.createElement("img");
    image.alt = "";
    image.width = image.height = 240;
    image.loading = "lazy";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    image.addEventListener("error", () => {
      preview.textContent = "Abrir imagen en Drive";
    }, { once: true });
    image.src = `https://drive.google.com/thumbnail?id=${file.id}&sz=w320`;
    preview.append(image);
    link.append(preview);
  }
  const label = document.createElement("span");
  label.className = "drive-label";
  label.textContent = file.name;
  link.append(label);
  if (file.group) {
    const subfolder = document.createElement("small");
    subfolder.textContent = file.group;
    link.append(subfolder);
  }
  return link;
}

function addBatch(moveFocus = false) {
  const start = next;
  const batch = filtered.slice(next, next + batchSize);
  results.append(...batch.map(renderCard));
  next += batch.length;
  more.hidden = next >= filtered.length;
  if (moveFocus) results.children[start]?.focus();
  status.textContent = filtered.length ? `${next} de ${filtered.length} recursos` : "No hay recursos para esta búsqueda.";
}

function render() {
  const query = normalize(search.value.trim());
  filtered = files.filter((file) => (!category.value || category.value === file.group) && file.search.includes(query));
  results.replaceChildren();
  next = 0;
  addBatch();
}

async function load() {
  try {
    const response = await fetch("/assets/drive-resources.json", { cache: "no-cache" });
    if (!response.ok) throw new Error("Catálogo no disponible");
    files = (await response.json()).flatMap((file) => {
      if (file.vegetation) return [];
      const path = file.path.map(key);
      if (path[0] === "derecho" && /^derecho-(penal|internacional|constitucional)$/.test(path[1])) {
        path[1] = path[1].slice("derecho-".length);
      }
      if (!prefix.every((part, index) => part === path[index]) || exclude.has(path[prefix.length])) return [];
      const url = new URL(file.url);
      if (url.protocol !== "https:" || !["drive.google.com", "docs.google.com"].includes(url.hostname) ||
          !/^[\w-]+$/.test(file.id)) return [];
      const group = file.path.slice(prefix.length).join(" / ");
      return [{ ...file, group, search: normalize(`${file.name} ${group}`) }];
    }).sort((a, b) => collator.compare(a.group, b.group) || collator.compare(a.name, b.name));
    const groups = [...new Set(files.map((file) => file.group).filter(Boolean))];
    for (const group of groups) category.add(new Option(group.replaceAll("-", " "), group));
    category.hidden = groups.length === 0;
    if (files.length) {
      section.hidden = false;
      filterForm.hidden = false;
      const empty = document.querySelector("[data-drive-empty]");
      if (empty) empty.hidden = true;
      render();
    } else if (!section.hidden) {
      status.textContent = "Todavía no hay recursos publicados en esta sección.";
    }
  } catch {
    if (!section.hidden) status.textContent = "No se pudo cargar el catálogo. Volvé a intentarlo recargando la página.";
  }
}

filterForm.addEventListener("submit", (event) => event.preventDefault());
search.addEventListener("input", render);
category.addEventListener("change", render);
more.addEventListener("click", () => addBatch(true));
load();
