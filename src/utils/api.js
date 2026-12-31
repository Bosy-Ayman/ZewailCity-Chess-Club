import { endSession, isSessionRejection, SESSION_ENDED_MESSAGE } from "./session";
const inFlightRequests = new Map();

const performSafeFetchJson = async (url, options = {}, config = {}) => {
  const method = String(options.method || 'GET').toUpperCase();
  const { retries = (method === 'GET' ? 1 : 0), retryDelayMs = 400, timeoutMs = 12000 } = config;
  let res;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        res = await fetch(url, { ...options, signal: options.signal || controller.signal });
      } finally {
        clearTimeout(timeout);
      }
      break;
    } catch (error) {
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs * (2 ** attempt)));
      }
    }
  }

  if (!res) {
    throw new Error(`Unable to reach the server after ${retries + 1} attempt${retries === 0 ? '' : 's'}. Check your connection and try again.`);
  }

  const text = await res.text();
  let data = null;

  if (text) {
    try {
      data = JSON.parse(text);
    } catch (e) {
      // Response is not valid JSON (e.g. HTML <!DOCTYPE... page)
    }
  }

  if (!res.ok) {
    // A refused session is not an error to show: it ends the session and asks the person to
    // sign in again, with the stored session cleared so nothing stays half signed in.
    // A 401 from the sign-in endpoints is an answer about the credentials, not an ended session:
    // typing a wrong password must say so, not tell the person their session expired.
    const isSignInRequest = /\/api\/(admin\/)?(login|google-login|signup)$/.test(String(url).split('?')[0]);
    if (isSessionRejection(res.status, data) && !isSignInRequest) {
      // Only end a session that exists. A public page may ask for something that needs a token,
      // and a 401 for a visitor who was never signed in must not read as "your session ended".
      const hadToken = typeof localStorage !== "undefined" && Boolean(localStorage.getItem("adminToken"));
      if (hadToken) endSession({ message: SESSION_ENDED_MESSAGE, reason: "rejected" });
      throw new Error(SESSION_ENDED_MESSAGE);
    }
    let errorMsg = `Server returned status ${res.status}`;
    if (data) {
      if (data.error && data.details) {
        errorMsg = `${data.error}: ${data.details}`;
      } else {
        errorMsg = data.error || data.details || data.message || errorMsg;
      }
    }
    throw new Error(errorMsg);
  }

  return data;
};

export const safeFetchJson = (url, options = {}, config = {}) => {
  const method = String(options.method || 'GET').toUpperCase();
  let bodyKey = '';
  if (typeof options.body === 'string') bodyKey = options.body;
  const key = `${method}:${url}:${bodyKey}`;
  if (inFlightRequests.has(key)) return inFlightRequests.get(key);
  const pending = performSafeFetchJson(url, options, config).finally(() => inFlightRequests.delete(key));
  inFlightRequests.set(key, pending);
  return pending;
};

export const safeSetLocalStorage = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch (e) {
    console.warn(`localStorage quota exceeded for key "${key}". Skipping cache.`, e.message);
  }
};

export const compressImage = (file, maxWidth = 250, maxHeight = 250, quality = 0.75) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target.result;
      img.onload = () => {
        const canvas = document.createElement("canvas");
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        resolve(dataUrl);
      };
      img.onerror = (err) => reject(err);
    };
    reader.onerror = (err) => reject(err);
  });
};

export const compressBase64Image = (dataUrl, maxWidth = 200, maxHeight = 200, quality = 0.75) => {
  return new Promise((resolve) => {
    if (!dataUrl || typeof dataUrl !== "string" || !dataUrl.startsWith("data:image")) {
      return resolve(dataUrl);
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL("image/jpeg", quality);
        resolve(compressed);
      } catch (e) {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
};

/**
 * Resolves a player's avatar URL based on:
 * 1. Custom avatar from user profile/database (customAvatars dictionary)
 * 2. Static club champion / executive photos in /Winners/ or /Images/
 * 3. Fallback to /Icons/unknown.png
 */
const CLUB_PORTRAITS = {
  "Abdelrahman Mohamed": "/Winners/AbdelrahmanMohamed.png",
  "Abdelrahman Mane3": "/Winners/AbdelrahmanMane3.png",
  "Abdelrahman Manee3": "/Winners/AbdelrahmanMane3.png",
  "Abdelwahab Hamdi": "/Winners/AbdelwahabHamdi.jpg",
  "Ahmed Elkodariy": "/Winners/AhmedElkodariy.PNG",
  "Bosy Ayman": "/Winners/BosyAyman.png",
  "Haneen Yasser": "/Winners/HaneenYasser.png",
  "Hanen Yasser": "/Winners/HaneenYasser.png",
  "Mazen Allam": "/Winners/MazenAllam.png",
  "Mazen Ayman": "/Winners/MazenAyman.jpg",
  "Mohamed Eslam": "/Winners/MohamedEslam.png",
  "Mohamed Ezz": "/Winners/MohamedEzz.jpg",
  "Mohamed Ahmed Ezz": "/Winners/MohamedEzz.jpg",
  "Omar Ezz": "/Winners/OmarEzz.jpg",
  "Omar Hafez": "/Winners/OmarHafez.jpeg",
  "Raphael Robier": "/Winners/RaphaelRobier.png",
  "Youssef Yasser": "/Winners/YoussefYasser.jpg",
  "Ahmed Emad": "/Winners/AhmedEmad.png",
  "Amr Khaled": "/Winners/AmrKhaled.jpg",
  "Noureldin Mohamed": "/Winners/NourEldinMohamed.jpg",
  "Nour Eldin Mohamed": "/Winners/NourEldinMohamed.jpg",
  "Noureldin Newer": "/Winners/NourEldinNewer.png",
  "Nour Eldin Newer": "/Winners/NourEldinNewer.png",
  "Salma Ashraf": "/Winners/SalmaAshraf.jpg",
  "Knights": "/Teams/25/Knights.png",
  "Gambling": "/Teams/25/Gambling.png",
  "Epsilon": "/Teams/25/Epsilon.png"
};

// The club's own portrait for a name, if it has one. Keyed by name, which is why an export
// that must show only a proven face turns this off.
const portraitFor = (name) => {
  const clean = String(name || "").trim().toLowerCase();
  if (!clean) return "";
  for (const [key, value] of Object.entries(CLUB_PORTRAITS)) {
    if (key.toLowerCase() === clean) return value;
  }
  return "";
};

export const getPlayerAvatarUrl = (name, customAvatars = {}, options = {}) => {
  const { allowStaticClubPhotos = true, preferStaticClubPhotos = false } = options;
  if (!name || name === "TBD" || name === "BYE" || name === "— BYE —" || name === "Unknown") {
    return "/Icons/unknown.png";
  }

  const clean = name.trim();
  const clubPortrait = allowStaticClubPhotos ? portraitFor(clean) : "";

  // The podium shows the club's own portrait of a winner where one exists: that is the picture
  // the club uses for the person, while the member photo may be anything they uploaded. The
  // account itself is untouched; only what the card draws changes.
  if (preferStaticClubPhotos && clubPortrait) return clubPortrait;

  // 1. Direct or case-insensitive match in dynamic profile pictures
  if (customAvatars && customAvatars[clean]) {
    return customAvatars[clean];
  }
  if (customAvatars) {
    const cleanLower = clean.toLowerCase();
    for (const [key, val] of Object.entries(customAvatars)) {
      if (key && key.toLowerCase() === cleanLower && val) {
        return val;
      }
    }
  }

  // 2. Static club player photos. An export that must show only a face proven to belong to the
  //    player turns this off: these pictures are keyed by a name, so a second member with the
  //    same name would inherit a stranger's photo.
  if (!allowStaticClubPhotos) return "/Icons/unknown.png";
  if (clubPortrait) return clubPortrait;

  // 3. Fallback
  return "/Icons/unknown.png";
};

