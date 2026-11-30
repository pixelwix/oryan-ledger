import {SECURITY_HOURLY} from './day-price.mjs?v=2.12.7';

export function signingValues(record) {
  const security = record.lines?.extras?.find(extra => extra.key === 'security');
  const hours = Number(security?.amount) / SECURITY_HOURLY;
  return {
    start: record.rentalWindow?.start || '',
    end: record.rentalWindow?.end || '',
    initial: String(Math.min(record.paid || 0, record.total ?? 0)),
    ...(record.security ? {securityHours: hours > 0 && hours <= 24 &&
      Math.abs(hours * 100 - Math.round(hours * 100)) < 1e-8 ? String(Number(hours.toFixed(2))) : ''} : {})
  };
}
