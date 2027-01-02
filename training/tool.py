"""Prepares pictures for LoRA training, describes them, and measures finished LoRAs.

Runs with the trainer's own Python, reads one JSON request from standard input, prints progress lines
that start with "PROGRESS" and one JSON answer at the end. It works offline and never changes an original.
"""
import hashlib
import json
import os
import re
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

ENGINE = Path(__file__).resolve().parent if "AZULEJO_TRAINER" not in os.environ else Path(os.environ["AZULEJO_TRAINER"])
Image.MAX_IMAGE_PIXELS = 100_000_000
AREA = 1024 * 1024  # what SDXL was trained on
STEP = 64
SAME_PICTURE = 6  # bits of 64 that may differ between two copies of a picture
SURE = 0.8  # how certain the finder has to be that something is a face
SAME_FACE = 0.363  # the limit that the authors of SFace recommend for "the same person"


def progress(done, total, what):
    print(f"PROGRESS {done} {total} {what}", flush=True)


class Faces:
    def __init__(self):
        self.finder = cv2.FaceDetectorYN.create(str(ENGINE / "models/yunet.onnx"), "", (320, 320), SURE, 0.3, 50)
        self.reader = cv2.FaceRecognizerSF.create(str(ENGINE / "models/sface.onnx"), "")

    def find(self, picture, wanted=0):
        """Faces from large to small, as (box in the picture, numbers that describe the face).

        With `wanted`, a picture with fewer faces is looked at again, larger and then with less certainty: from head to
        toe, or turned away a little, people's faces are easily missed.
        """
        bgr = cv2.cvtColor(np.asarray(picture), cv2.COLOR_RGB2BGR)
        small, scale, found = self.look(bgr)
        for longest, sure in ((2048, SURE), (2048, 0.6)) if wanted else ():
            if found is not None and len(found) >= wanted:
                break
            closer = self.look(bgr, (longest,), sure, larger=True)
            if closer[2] is not None and (found is None or len(closer[2]) > len(found)):
                small, scale, found = closer
        return self.read(small, scale, found)

    def look(self, bgr, sizes=(1024, 384), sure=SURE, larger=False):
        """The picture as it was looked at, its scale, and what was found there."""
        # The finder misses faces that fill a large picture, but sees them when the picture is small.
        self.finder.setScoreThreshold(sure)
        for longest in sizes:
            scale = longest / max(bgr.shape[:2])
            if not larger:
                scale = min(1.0, scale)
            small = cv2.resize(bgr, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC) if scale != 1 else bgr
            self.finder.setInputSize((small.shape[1], small.shape[0]))
            _, found = self.finder.detect(small)
            if found is not None:
                break
        self.finder.setScoreThreshold(SURE)
        return small, scale, found

    def read(self, small, scale, found):
        faces = []
        for row in found if found is not None else []:
            feature = self.reader.feature(self.reader.alignCrop(small, row)).flatten()
            faces.append(([float(v) / scale for v in row[:4]], feature / (np.linalg.norm(feature) or 1), [[float(row[4 + 2 * at]) / scale, float(row[5 + 2 * at]) / scale] for at in range(5)]))
        faces.sort(key=lambda face: -face[0][2] * face[0][3])
        self.marks = [marks for _, _, marks in faces]  # both eyes, the nose and the corners of the mouth, for the last picture
        return [(box, feature) for box, feature, _ in faces]


def find(request):
    """Every face in each picture, as left, top, width and height in pixels, with its five points. Changes nothing."""
    faces = Faces()
    pictures, marks = [], []
    for name in request["files"]:
        with Image.open(name) as opened:
            pictures.append([box for box, _ in faces.find(opened.convert("RGB"), int(request.get("wanted", 0)))])
            marks.append(faces.marks)
    return {"pictures": pictures, "marks": marks}


def look(request):
    """What each picture is worth as a portrait: its face, how sharp and how bright it is. Changes nothing."""
    faces = Faces()
    pictures = []
    for at, name in enumerate(request["files"]):
        progress(at, len(request["files"]), "Looking at pictures")
        with Image.open(name) as opened:
            picture = opened.convert("RGB")
        width, height = picture.size
        bgr = cv2.cvtColor(np.asarray(picture), cv2.COLOR_RGB2BGR)
        found, scale = None, 1.0
        for longest in (1024, 384):
            scale = min(1.0, longest / max(width, height))
            small = cv2.resize(bgr, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else bgr
            faces.finder.setInputSize((small.shape[1], small.shape[0]))
            _, found = faces.finder.detect(small)
            if found is not None:
                break
        rows = sorted(found if found is not None else [], key=lambda row: -row[2] * row[3])
        box, sure, turn, part = None, 0.0, 0.0, picture
        if rows:
            x, y, w, h = (float(v) / scale for v in rows[0][:4])
            sure = float(rows[0][14])
            right, left, nose = float(rows[0][4]), float(rows[0][6]), float(rows[0][8])
            middle, half = (right + left) / 2, abs(left - right) / 2 or 1.0
            turn = min(1.0, abs(nose - middle) / half)
            box = [x / width, y / height, w / width, h / height]
            part = picture.crop((max(0, int(x)), max(0, int(y)), min(width, int(x + w)), min(height, int(y + h))))
        # Always at the same size, so that a small and a large face can be compared.
        grey = np.asarray(part.convert("L").resize((256, max(1, round(256 * part.height / max(1, part.width)))), Image.LANCZOS), dtype=np.float32)
        tiny = np.asarray(picture.convert("L").resize((9, 8), Image.LANCZOS), dtype=np.int16)
        bits = "".join("1" if bit else "0" for bit in (tiny[:, 1:] > tiny[:, :-1]).flatten())
        # Someone in the background with a tiny face isn't a second subject.
        subjects = [row for row in rows if row[2] * row[3] > 0.15 * rows[0][2] * rows[0][3]]
        pictures.append({"faces": len(subjects), "box": box, "sure": sure, "turn": turn, "sharp": float(cv2.Laplacian(grey, cv2.CV_32F).var()), "light": float(grey.mean()), "contrast": float(grey.std()), "print": f"{int(bits, 2):016x}"})
    return {"pictures": pictures}


def bucket(width, height):
    """The training size with the closest proportions. A small picture gets a small size, so nothing is enlarged."""
    area = min(AREA, width * height)
    best = None
    for w in range(512, 2048 + 1, STEP):
        h = int(area / w) // STEP * STEP
        if h < 512 or h > 2048:
            continue
        error = abs(np.log((w / h) / (width / height)))
        if best is None or error < best[0]:
            best = (error, w, h)
    return (best[1], best[2]) if best else None


def fit(picture, size, face):
    """Shrinks to cover the training size, then trims the few remaining pixels away from the face."""
    width, height = size
    scale = max(width / picture.width, height / picture.height)
    w, h = max(width, round(picture.width * scale)), max(height, round(picture.height * scale))
    resized = picture.resize((w, h), Image.LANCZOS) if (w, h) != picture.size else picture
    left, top = (w - width) / 2, (h - height) / 2
    if face:
        x, y, fw, fh = (v * scale for v in face)
        left = min(max(left, x + fw * 1.2 - width), max(0, x - fw * 0.2))
        top = min(max(top, y + fh * 1.1 - height), max(0, y - fh * 0.4))
    left, top = int(min(max(left, 0), w - width)), int(min(max(top, 0), h - height))
    trimmed = 1 - (width * height) / (w * h)
    return resized.crop((left, top, left + width, top + height)), trimmed


def sharpness(picture):
    grey = np.asarray(picture.convert("L").resize((768, round(768 * picture.height / picture.width)), Image.LANCZOS), dtype=np.float32)
    return float(cv2.Laplacian(grey, cv2.CV_32F).var())


def prepare(request):
    import imagehash

    folder = Path(request["folder"])
    choices = request.get("choices", {})
    faces = Faces()
    names = sorted(name for name in os.listdir(folder / "original") if not name.startswith("."))
    # Numbers follow the order of arrival, so that a new picture never takes the number, and the caption, of another.
    order = {name: at for at, name in enumerate(request.get("order", []))}
    names.sort(key=lambda name: order.get(name, len(order)))
    images, hashes, prints = [], {}, []
    for at, name in enumerate(names):
        progress(at, len(names), "Checking pictures")
        entry = {"file": name, "problems": [], "notes": [], "use": False, "score": 0, "width": 0, "height": 0, "faces": 0, "framing": None, "duplicateOf": None, "bucket": None, "processed": None, "likeness": None}
        images.append(entry)
        path = folder / "original" / name
        content = hashlib.sha256(path.read_bytes()).hexdigest()
        entry["sha256"] = content
        try:
            with Image.open(path) as opened:
                opened.load()  # a cut-off file fails here
                picture = ImageOps.exif_transpose(opened).convert("RGB")
        except Exception as error:  # Pillow raises many kinds for damaged files
            entry["problems"].append(f"It is damaged or isn't a picture ({type(error).__name__}).")
            continue
        entry["width"], entry["height"] = picture.size
        if content in hashes:
            entry["duplicateOf"] = hashes[content]
            entry["problems"].append(f"It is the same file as {hashes[content]}.")
            continue
        hashes[content] = name
        entry["bucket"] = bucket(*picture.size)
        found = faces.find(picture)
        entry["faces"] = len([1 for box, _ in found if box[2] * box[3] > 0.15 * found[0][0][2] * found[0][0][3]])
        entry["_face"], entry["_feature"] = (found[0] if found else (None, None))
        sharp = sharpness(picture)
        grey = np.asarray(picture.convert("L"))
        clipped = float(((grey < 4) | (grey > 251)).mean())
        pixels = picture.width * picture.height
        share = found[0][0][3] / picture.height if found else 0
        entry["framing"] = "no face" if not found else "close-up" if share > 0.3 else "half body" if share > 0.13 else "full body"
        # Out of 100: 40 for size, 40 for sharpness, 20 for light.
        entry["score"] = round(40 * min(1, pixels / AREA) + 40 * min(1, sharp / 120) + 20 * (1 - min(1, clipped / 0.35)))
        if entry["bucket"] is None:
            entry["problems"].append("It is too small, or too long and narrow.")
        elif pixels < 0.6 * AREA:
            entry["problems"].append(f"It is small: {picture.width} × {picture.height}. It isn't enlarged.")
        if sharp < 15:
            entry["problems"].append("It is blurred.")
        if clipped > 0.35:
            entry["notes"].append("Much of it is pure black or white.")
        if entry["faces"] > 1:
            entry["problems"].append(f"It shows {entry['faces']} faces.")
        if not found:
            entry["notes"].append("No face was found.")
        prints.append((entry, imagehash.phash(picture)))
    # Of near copies, only the best is used.
    kept = []
    for entry, print_ in sorted(prints, key=lambda pair: (-pair[0]["score"], pair[0]["file"])):
        twin = next((other for other, seen in kept if print_ - seen <= SAME_PICTURE), None)
        if twin:
            entry["duplicateOf"] = twin["file"]
            entry["problems"].append(f"It is nearly the same as {twin['file']}.")
        else:
            kept.append((entry, print_))
    # One dataset is one subject: a face unlike the others is probably someone else.
    known = [entry for entry, _ in kept if entry.get("_feature") is not None and entry["faces"] == 1]
    if len(known) >= 3:
        features = np.stack([entry["_feature"] for entry in known])
        for at, entry in enumerate(known):
            entry["likeness"] = round(float(np.median(np.delete(features, at, 0) @ features[at])), 3)
            if entry["likeness"] < SAME_FACE:
                entry["problems"].append("The face doesn't look like the one in the other pictures.")
    processed = folder / "processed"
    processed.mkdir(exist_ok=True)
    for old in processed.iterdir():  # made by an earlier run of this function
        if re.fullmatch(r"\d{3}\.(png|txt)", old.name):
            old.unlink()
    used = []
    for at, entry in enumerate(images):
        progress(at, len(images), "Fitting pictures to training sizes")
        usable = entry["bucket"] is not None and entry["width"] > 0
        entry["use"] = usable and choices.get(entry["file"], not entry["problems"])
        face = entry.pop("_face", None)
        entry.pop("_feature", None)
        if not entry["use"]:
            continue
        with Image.open(folder / "original" / entry["file"]) as opened:
            picture, trimmed = fit(ImageOps.exif_transpose(opened).convert("RGB"), entry["bucket"], face)
        entry["processed"] = f"{at + 1:03d}.png"
        entry["trimmed"] = round(trimmed, 4)
        picture.save(processed / entry["processed"])
        used.append(entry)
    warnings = []
    frames = {kind: sum(entry["framing"] == kind for entry in used) for kind in ("close-up", "half body", "full body", "no face")}
    if len(used) < 10:
        warnings.append(f"Only {len(used)} usable pictures. 15 to 30 different ones give a much better likeness.")
    elif len(used) < 15:
        warnings.append(f"{len(used)} usable pictures are on the low side. 15 to 30 are better.")
    if used and len(used) - frames["no face"] < 5:
        warnings.append("Fewer than 5 pictures show the face.")
    if used and max(frames.values()) > 0.85 * len(used) and len(used) >= 5:
        warnings.append(f"Nearly all pictures are framed the same way ({max(frames, key=frames.get)}), so other framings will be weaker.")
    likeness = [entry["likeness"] for entry in used if entry["likeness"] is not None]
    if likeness and np.median(likeness) < 0.5:
        warnings.append("The faces vary a lot between pictures, so the likeness may be loose.")
    small = [entry for entry in used if entry["width"] * entry["height"] < AREA]
    if small:
        warnings.append(f"{len(small)} pictures are smaller than SDXL's own size.")
    quality = round(float(np.mean([entry["score"] for entry in used])) * min(1, len(used) / 15)) if used else 0
    sheet(folder, images)
    return {"images": images, "summary": {"found": len(images), "usable": len(used), "quality": quality, "framing": frames, "likeness": round(float(np.median(likeness)), 3) if likeness else None, "warnings": warnings, "buckets": sorted({tuple(entry["bucket"]) for entry in used})}}


def sheet(folder, images):
    """All pictures on one page, with what was decided about each."""
    side, text, columns = 240, 42, 6
    rows = max(1, -(-len(images) // columns))
    page = Image.new("RGB", (columns * (side + 10) + 10, rows * (side + text + 10) + 10), "#fbf6ea")
    draw, font = ImageDraw.Draw(page), ImageFont.load_default(13)
    for at, entry in enumerate(images):
        x, y = 10 + at % columns * (side + 10), 10 + at // columns * (side + text + 10)
        if entry["width"]:
            with Image.open(folder / "original" / entry["file"]) as opened:
                thumb = ImageOps.exif_transpose(opened).convert("RGB")
                thumb.thumbnail((side, side))
            if not entry["use"]:
                thumb = Image.blend(thumb, Image.new("RGB", thumb.size, "#fbf6ea"), 0.6)
            page.paste(thumb, (x + (side - thumb.width) // 2, y + (side - thumb.height) // 2))
        draw.rectangle((x - 1, y - 1, x + side, y + side), outline="#1f3f9e" if entry["use"] else "#a3431f", width=2)
        draw.text((x, y + side + 4), f"{entry['processed'] or 'left out'}  score {entry['score']}  {entry['framing'] or ''}", fill="#1c2340", font=font)
        draw.text((x, y + side + 22), (entry["problems"] or [f"{entry['width']} x {entry['height']}"])[0][:38], fill="#1c2340" if entry["use"] else "#a3431f", font=font)
    page.save(folder / "contact-sheet.jpg", quality=88)


def describe(request):
    """Writes captions/<picture>.txt for every used picture. Captions that a person wrote stay."""
    import torch
    from transformers import BlipForConditionalGeneration, BlipProcessor

    folder, trigger, subject = Path(request["folder"]), request["trigger"], request["subject"]
    captions = folder / "captions"
    captions.mkdir(exist_ok=True)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    name = "Salesforce/blip-image-captioning-large"
    processor = BlipProcessor.from_pretrained(name)
    model = BlipForConditionalGeneration.from_pretrained(name, dtype=torch.float16 if device == "cuda" else torch.float32).to(device).eval()
    result = {}
    for at, picture in enumerate(request["pictures"]):
        progress(at, len(request["pictures"]), "Describing pictures")
        with Image.open(folder / "processed" / picture) as opened:
            inputs = processor(opened.convert("RGB"), return_tensors="pt").to(device, model.dtype)
        with torch.inference_mode():
            words = processor.decode(model.generate(**inputs, max_new_tokens=60, num_beams=4)[0], skip_special_tokens=True)
        result[picture] = caption(words, trigger, subject)
        (captions / picture).with_suffix(".txt").write_text(result[picture] + "\n")
    return {"captions": result, "device": device}


COLOUR = r"(?:very |light |dark |long |short |curly |wavy |straight |blonde? |black |brown |red |auburn |ginger |brunette |gr[ea]y |white |blue |green |hazel |amber |dark |bright |big |beautiful |and )"
FEATURE = rf"(?:an? )?{COLOUR}*(?:hair|eyes|eye|freckles)\b"


def caption(words, trigger, subject):
    """The trigger word, and what may change from picture to picture. What always belongs to the person, such as
    the colour of the eyes, is left out, so that the LoRA connects it with the trigger word."""
    words = re.sub(r"\s+", " ", re.sub(r"\b(arafed|araffed|araffe|araffy|there is|there are)\b", " ", words.lower())).strip(" .")
    words = re.sub(r"^(?:this is |a close ?up of |an? (?:image|picture|photo|portrait) of |close ?up of )+", "", words)
    match = re.match(r"^(?:an?|the|one)?\s*((?:\w+ ){0,3}?)(?:woman|girl|lady|female|model|man|boy|person)\b", words)
    rest = words[match.end():] if match else f" {words}"
    kept = {"smiling", "laughing", "wet", "sitting", "standing"}
    before = " ".join(word for word in (match.group(1).split() if match else []) if word in kept)
    rest = re.sub(r"^\s*'?\s*s\s+(?:face|head)\b", " close up", rest)
    rest = re.sub(r"\bthis is (?:an? |the )?(?:image|picture|photo|portrait|close ?up) of (?:an? |the )?(?:woman|girl|lady|man|boy|person)\b", " ", rest)
    rest = re.sub(r"\b(?:with|and) (?:an? |her |his )?(?:\w+ ){0,2}(?:breasts?|chest|cleavage)\b", " ", rest)
    rest = re.sub(r"\bthat is\b|\bwho is\b", " ", rest)
    rest = re.sub(r"\b(?:and )?posing for (?:a|the) (?:picture|photo|camera)\b|\bon (?:her|his|their) face\b", " ", rest)
    rest = re.sub(rf"\b(?:with|and|has) {FEATURE}(?: and {FEATURE})*(?= (?:and|with|in|on|at|by|is|wearing|holding|looking|smiling|sitting|standing)\b|\s*,|\s*$)", " ", rest)
    rest = re.sub(r"\s+", " ", rest).strip(" ,'")
    rest = re.sub(r"^and an? ", "with a ", rest)
    rest = re.sub(r"^(?:and|is) ", "", rest)
    return ", ".join(part for part in (f"{trigger} {subject}", before, rest) if part)


def evaluate(request):
    """Compares pictures made with a LoRA with the pictures it learned from, and with the same picture without it."""
    faces = Faces()
    known = []
    for file in request["references"]:
        with Image.open(file) as opened:
            found = faces.find(opened.convert("RGB"))
        if found:
            known.append(found[0][1])
    centre = np.mean(known, axis=0) if known else None
    if centre is not None:
        centre = centre / np.linalg.norm(centre)
    plain, results = {}, []
    for each in sorted(request["images"], key=lambda each: each["strength"]):
        with Image.open(each["file"]) as opened:
            picture = opened.convert("RGB")
        found = faces.find(picture)
        tones = np.asarray(picture.resize((256, 256)), dtype=np.float32)
        if each["strength"] == 0:
            plain[each["prompt"]] = tones
        base = plain.get(each["prompt"])
        hsv = np.asarray(picture.convert("HSV"), dtype=np.float32)
        results.append({
            "job": each["job"],
            "likeness": round(float(found[0][1] @ centre), 3) if found and centre is not None else None,
            "faces": len(found),
            "changed": round(float(np.abs(tones - base).mean()), 2) if base is not None else None,
            "sharpness": round(sharpness(picture), 1),
            "saturation": round(float(hsv[..., 1].mean()), 1),
            "clipped": round(float(((hsv[..., 2] < 4) | (hsv[..., 2] > 251)).mean()), 4),
        })
    # How alike the training pictures are to their own average. A LoRA can't be expected to do better.
    ceiling = round(float(np.median([face @ centre for face in known])), 3) if known else None
    return {"results": results, "ceiling": ceiling, "same": SAME_FACE}


if __name__ == "__main__":
    work = {"faces": find, "look": look, "prepare": prepare, "describe": describe, "evaluate": evaluate}[sys.argv[1]]
    print("ANSWER " + json.dumps(work(json.load(sys.stdin))), flush=True)
