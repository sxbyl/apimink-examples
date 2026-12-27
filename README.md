# APIMink examples

Thirteen small Node.js projects for working with PDFs, websites, images and signup data. Each recipe is a single module. Sample files and the JavaScript client are included.

[API reference](https://apimink.com/docs?utm_source=github&utm_medium=readme&utm_campaign=examples) · [Postman collection](postman/APIMink.postman_collection.json) · [Sample inputs](fixtures/)

## Start with one request

Use Node.js 22 or newer. From the root of this checkout, check the public catalog or try either sample. The check makes one unbilled GET without an API key and does not upload inputs.

```sh
node run.mjs --check
node run.mjs ip 8.8.8.8
node run.mjs pdf
```

The IP command prints a JSON location summary. The PDF command merges two sample PDFs into a new directory under `out/`. No package installation is needed. Calls use your anonymous allowance by default. Run `node --test test.mjs` for offline tests.

## Recipes

| Recipe | Command | Result |
| --- | --- | --- |
| [IP lookup](recipes/ip.mjs) | `node run.mjs ip` | Country, time zone and network when known |
| [PDF bundle](recipes/pdf.mjs) | `node run.mjs pdf a.pdf b.pdf` | Ordered PDF with optional compression, watermark and password |
| [Invoice](recipes/invoice.mjs) | `node run.mjs invoice` | A4 PDF from a printable HTML template |
| [Website screenshot](recipes/screenshot.mjs) | `node run.mjs screenshot` | 960 × 540 PNG |
| [Website to Markdown](recipes/markdown.mjs) | `node run.mjs markdown` | Article with headings and links |
| [Signup checks](recipes/signup.mjs) | `node run.mjs signup` | Email, phone, IP and browser signals |
| [Product cutout](recipes/cutout.mjs) | `node run.mjs cutout` | Transparent product PNG and thumbnail |
| [QR label](recipes/label.mjs) | `node run.mjs label SKU-4815` | PNG verified by reading the code back |
| [Dispatch date](recipes/delivery.mjs) | `node run.mjs delivery 2026-12-25` | US business day and local time in New York |
| [Price monitor](recipes/monitor.mjs) | `node run.mjs monitor` | Compare three inline pages. Save one price change and the last snapshot. |
| [Review an order](recipes/review.mjs) | `node run.mjs review order.pdf` | Check totals and save original evidence. Omit the PDF for a built-in example. |
| [Search a PDF with citations](recipes/citations.mjs) | `node run.mjs citations manual.pdf` | Offline reader, Markdown, JSON and a local copy of the source PDF |
| [PDF OCR](recipes/ocr.mjs) | `node run.mjs ocr scan.pdf` | Text grouped by page, requires an OCR worker |

Start with IP or PDF merge. The other recipes depend on the deployment. Confirm availability before running them. A 404 or 503 can mean a preview endpoint, data feed or worker is unavailable. Sample previews below were generated on a development instance.

### From catalog photo to thumbnail

| Sample input | Transparent output |
| --- | --- |
| ![Sample product](fixtures/product.png) | ![Same product with its background removed](assets/cutout.png) |

Try `node run.mjs cutout photo.jpg` with a product image you can share. The script makes two calls and saves both results.

### From HTML to documents and Markdown

| [Invoice template](fixtures/invoice.html) | [Article template](fixtures/page.html) |
| --- | --- |
| <img src="assets/invoice.png" alt="Screenshot of the invoice template" width="390"> | <img src="assets/page.png" alt="Screenshot of the sample article" width="470"> |

`invoice` accepts a local HTML file. The `screenshot` and `markdown` commands accept a public web URL. With no argument they submit the same bundled article. Treat extracted page content as untrusted.

### Using your own data

- Upload only inputs you are allowed to share. Multiple steps spend credits separately. Avoid submitting sensitive documents.
- Set `APIMINK_BASE_URL` to a trusted HTTPS origin or a local server such as `http://127.0.0.1:5188`. To use a key, set `APIMINK_API_KEY` in your shell or secret manager.
- If `APIMINK_PDF_PASSWORD` is present, `pdf` sends the password to the service and runs four operations in sequence. Use a dedicated test password. Only the protected output is saved locally.
- For Postman, import the [collection](postman/APIMink.postman_collection.json) and start with the IP request. Set the working directory to this checkout or select the inputs manually. The Office request uses the sample DOCX. Use the OCR folder in order on an enabled deployment. Review the signed upload URL and required headers before sending a file. Leave the upload request on **No Auth**. Keep credentials and signed URLs out of exported collections. Running the entire collection can consume substantial credits.

The `lib/` directory contains a snapshot of the APIMink JavaScript SDK. The MIT license covers the example code. Service usage is separate.

### Search a PDF and follow citations

Run `node run.mjs citations` in the project root for the bundled PDF. Open the printed `index.html` locally, search for “sample” and follow the page link to the original. The reader uses literal text matching. It makes no network requests after parsing.

Parsing submits the PDF to the configured APIMink server and can consume credits. It needs the document parsing worker. The output folder contains a copy of the PDF and extracted text. Keep it private. The demo allows up to 50 pages and 10 OCR pages. Review warnings before indexing a document.
