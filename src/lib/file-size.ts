const UNITS = ['bytes', 'KB', 'MB', 'GB'];

/** Shows a size for people, such as `1.4 MB`. */
export function formatFileSize(bytes: number): string {
  let value = bytes;
  let unit = 0;
  // Rounded first, so that nothing is shown as `1024 KB`
  while (Math.round(value * 10) / 10 >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  if (bytes === 1) return '1 byte';
  return `${unit === 0 || value >= 100 ? Math.round(value) : Math.round(value * 10) / 10} ${UNITS[unit]}`;
}
