const fs = require("node:fs");
const path = require("node:path");

const source = path.join(__dirname, "..", "node_modules", "pdfjs-dist", "build", "pdf.worker.min.mjs");
const destinationDirectory = path.join(__dirname, "..", "public");
const destination = path.join(destinationDirectory, "pdf.worker.min.mjs");

if (!fs.existsSync(source)) {
  throw new Error("pdfjs-dist worker is missing. Run npm install before preparing the PDF workbench.");
}
fs.mkdirSync(destinationDirectory, { recursive: true });
fs.copyFileSync(source, destination);
