export const signingTestMarker = 'TEST MODE: not legally binding';

export function signingNotice(action, renterName, reason, mode) {
  const [subject,message] = {
    cancel: ['Your O’Ryan signature request was cancelled','The center cancelled this signature request. The signing link is closed.'],
    decline: ['Update to your O’Ryan rental agreement','The center declined to countersign your agreement and closed the signing link.'],
    replace: ['An updated O’Ryan agreement is on its way','The old signing link is closed. Look for a separate invitation to sign the updated agreement.']
  }[action];
  const firstName = renterName?.trim().split(/\s+/)[0];
  const test = mode === 'test';
  return {subject:(test?'[TEST MODE] ':'')+subject,
    body:['Hello'+(firstName?' '+firstName:'')+',', ...(test?[signingTestMarker+'.']:[]),
      message,'Reason shared by the center: '+reason].join('\n\n')};
}
