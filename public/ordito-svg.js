import { html as baseHtml } from "@orditojs/core-original";

/*
 * Chrome validates SVG geometry attributes while a parsed skeleton is cloned.
 * Ordito's template runtime temporarily puts private-use sentinels in those
 * attributes, which Chrome reports as invalid values before the runtime can
 * replace them with reactive bindings. This facade keeps that implementation
 * detail out of SVG markup without changing Ordito or creating another kernel.
 *
 * Only interpolated attributes on SVG elements are renamed. A static marker
 * remembers the real name after core has collected the binding. Core then
 * writes the temporary data attribute; the small forwarding methods below
 * redirect later writes to the real SVG attribute and remove the temporary
 * one. HTML attributes, text bindings, events, refs, styles, and HTML
 * templates are untouched.
 */
const SVG_TEMPLATE_RE = /<(?:svg|path|circle|rect|line|polyline|polygon|ellipse|text|g|defs|clipPath|mask|marker|linearGradient|radialGradient|stop|use|image|foreignObject)\b/i;
const TOKEN = "\uE001";
const PREFIX = "data-ordito-svg-";
const MARKER = `${PREFIX}bind-`;
const HTML_VOID_RE = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i;
const PASS_THROUGH_ATTRS = new Set([
	"alt", "autocomplete", "autofocus", "checked", "class", "contenteditable",
	"dir", "disabled", "download", "draggable", "form", "hidden", "href",
	"id", "lang", "list", "max", "min", "multiple", "name", "pattern",
	"placeholder", "readonly", "ref", "required", "role", "selected", "src",
	"step", "style", "tabindex", "title", "type", "value", "xlink:href",
]);
const prepared = new WeakMap();

function isSvgTemplate(strings) {
	return strings.some((part) => SVG_TEMPLATE_RE.test(part));
}

function shouldTransform(attribute) {
	const lower = attribute.toLowerCase();
	return !PASS_THROUGH_ATTRS.has(lower)
		&& !lower.startsWith("on")
		&& !lower.startsWith("data-")
		&& !lower.startsWith("aria-")
		&& !lower.startsWith("xmlns");
}

// Scan tags with quote awareness and track SVG/HTML namespace context. This
// matters for an HTML template that contains a literal <svg> as well as for
// svgPart's temporary <svg> wrapper. foreignObject returns to HTML context.
function scanTags(markup) {
	const tags = [];
	const stack = [];
	let start = markup.indexOf("<");
	while (start !== -1) {
		let quote = null;
		let end = start + 1;
		for (; end < markup.length; end += 1) {
			const char = markup[end];
			if (quote !== null) {
				if (char === quote) quote = null;
			} else if (char === '"' || char === "'") {
				quote = char;
			} else if (char === ">") {
				break;
			}
		}
		if (end >= markup.length) break;
		const raw = markup.slice(start, end + 1);
		const match = raw.match(/^<\s*(\/?)\s*([A-Za-z][\w:.-]*)/);
		if (match !== null) {
			const closing = match[1] === "/";
			const name = match[2].toLowerCase();
			const parentSvg = stack.length > 0 ? stack[stack.length - 1].svg : false;
			const ownSvg = parentSvg || name === "svg";
			tags.push({ start, end: end + 1, svg: ownSvg });
			if (closing) {
				for (let i = stack.length - 1; i >= 0; i -= 1) {
					if (stack[i].name === name) {
						stack.length = i;
						break;
					}
				}
			} else {
				const childSvg = ownSvg && name !== "foreignobject";
				if (!raw.endsWith("/>") && !HTML_VOID_RE.test(name)) {
					stack.push({ name, svg: childSvg });
				}
			}
		}
		start = markup.indexOf("<", end + 1);
	}
	return tags;
}

function insideQuote(tag, index) {
	let quote = null;
	for (let i = 1; i < index; i += 1) {
		const char = tag[i];
		if (quote !== null) {
			if (char === quote) quote = null;
		} else if (char === '"' || char === "'") {
			quote = char;
		}
	}
	return quote !== null;
}

function prepare(strings) {
	if (!isSvgTemplate(strings)) return { strings, bindings: [] };
	const cached = prepared.get(strings);
	if (cached !== undefined) return cached;

	// Give each interpolation a token while inspecting the markup. The token
	// is not Ordito's sentinel and is never sent to the browser as an SVG
	// attribute value.
	let markup = "";
	for (let i = 0; i < strings.length; i += 1) {
		markup += strings[i];
		if (i < strings.length - 1) markup += `${TOKEN}${i}${TOKEN}`;
	}

	const parts = [...strings];
	const bindings = [];
	const seen = new Set();
	// Attribute values in these demos are simple quoted values or whole
	// interpolations. The quote-aware tag scan avoids being fooled by `>` in
	// a literal attribute value.
	const attrRe = /(^|\s)([A-Za-z_][\w:.-]*)\s*=\s*(["']?)\uE001(\d+)\uE001\3(?=\s|\/?>|$)/g;
	for (const tagInfo of scanTags(markup)) {
		if (!tagInfo.svg) continue;
		const tag = markup.slice(tagInfo.start, tagInfo.end);
		attrRe.lastIndex = 0;
		let match;
		while ((match = attrRe.exec(tag)) !== null) {
			const actual = match[2];
			const index = Number(match[4]);
			if (!shouldTransform(actual) || insideQuote(tag, match.index) || seen.has(index)) continue;
			const before = parts[index];
			const ending = before.match(/([A-Za-z_][\w:.-]*)(\s*=\s*["']?)$/);
			if (ending === null || ending[1] !== actual) continue;
			const placeholder = `${PREFIX}${actual.toLowerCase()}`;
			const marker = `${MARKER}${actual.toLowerCase()}`;
			const at = ending.index;
			parts[index] = `${before.slice(0, at)}${marker}="${actual}" ${placeholder}${before.slice(at + actual.length)}`;
			bindings.push({ actual, placeholder, marker });
			seen.add(index);
		}
	}

	let result = { strings, bindings: [] };
	if (bindings.length > 0) {
		const frozen = parts;
		Object.defineProperty(frozen, "raw", { value: parts });
		Object.freeze(frozen);
		result = { strings: frozen, bindings };
	}
	prepared.set(strings, result);
	return result;
}

function installForwarding(result, bindings) {
	if (bindings.length === 0) return result;
	const byMarker = new Map(bindings.map((binding) => [binding.marker, binding]));
	const cleanups = [];

	function visit(node) {
		if (node.nodeType === 1) {
			const element = node;
			const elementBindings = [];
			for (const name of [...element.getAttributeNames()]) {
				const binding = byMarker.get(name);
				if (binding === undefined) continue;
				elementBindings.push(binding);
				element.removeAttribute(name);
			}
			if (elementBindings.length > 0) {
				const forwarding = new Map();
				for (const binding of elementBindings) {
					forwarding.set(binding.placeholder, binding.actual);
					const value = element.getAttribute(binding.placeholder);
					if (value === null) element.removeAttribute(binding.actual);
					else {
						element.setAttribute(binding.actual, value);
						element.removeAttribute(binding.placeholder);
					}
				}
				const originalSet = element.setAttribute.bind(element);
				const originalRemove = element.removeAttribute.bind(element);
				const setDescriptor = Object.getOwnPropertyDescriptor(element, "setAttribute");
				const removeDescriptor = Object.getOwnPropertyDescriptor(element, "removeAttribute");
				function setAttribute(name, value) {
					const actual = forwarding.get(String(name).toLowerCase());
					return originalSet(actual ?? name, value);
				}
				function removeAttribute(name) {
					const actual = forwarding.get(String(name).toLowerCase());
					return originalRemove(actual ?? name);
				}
				element.setAttribute = setAttribute;
				element.removeAttribute = removeAttribute;
				cleanups.push(() => {
					if (element.setAttribute === setAttribute) {
						if (setDescriptor) Object.defineProperty(element, "setAttribute", setDescriptor);
						else delete element.setAttribute;
					}
					if (element.removeAttribute === removeAttribute) {
						if (removeDescriptor) Object.defineProperty(element, "removeAttribute", removeDescriptor);
						else delete element.removeAttribute;
					}
				});
			}
		}
		for (const child of [...node.childNodes]) visit(child);
	}
	visit(result.fragment);

	const dispose = result.dispose;
	let disposed = false;
	result.dispose = () => {
		if (disposed) return;
		disposed = true;
		dispose();
		for (const cleanup of cleanups.splice(0)) cleanup();
	};
	return result;
}

export function html(strings, ...values) {
	const preparedTemplate = prepare(strings);
	return installForwarding(baseHtml(preparedTemplate.strings, ...values), preparedTemplate.bindings);
}
