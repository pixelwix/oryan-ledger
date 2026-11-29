export const signWellScript = 'https://static.signwell.com/assets/embedded.js';
export const signWellFrames = ['https://www.signwell.com', 'https://app.signwell.com', 'https://signwell.com'];
export function allowedSigningUrl(value) {
  try {
    const url = new URL(value);
    return !url.username && !url.password && signWellFrames.includes(url.origin);
  } catch {
    return false;
  }
}
