export function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
}

export function responsesContent(input) {
  const texts = [];
  const images = [];
  let hasInvalidImage = false;
  const items = typeof input === "string" ? [input] : Array.isArray(input) ? input : [];
  for (const item of items) {
    if (typeof item === "string") {
      texts.push(item);
      continue;
    }
    if (!plainObject(item)) continue;
    const content = item.content === undefined ? [item] : Array.isArray(item.content) ? item.content : [item.content];
    for (const part of content) {
      if (typeof part === "string") texts.push(part);
      else if (part && ["input_text", "text"].includes(part.type) && typeof part.text === "string") texts.push(part.text);
      else if (part && ["input_image", "image_url"].includes(part.type)) {
        const image = part.image_url;
        const value = typeof image === "string" ? image : image?.url;
        const url = typeof value === "string" ? value.trim() : "";
        if (url) images.push(url);
        else hasInvalidImage = true;
      }
    }
  }
  return { prompt: texts.filter((value) => value.trim()).join("\n"), images, hasInvalidImage };
}

export function multipartMetadata(value) {
  try {
    return JSON.parse(value);
  } catch (e) {
    throw new Error("metadata must be a JSON object string", { cause: e });
  }
}
