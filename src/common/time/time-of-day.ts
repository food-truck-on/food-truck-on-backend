/** DB `time`(`HH:mm:ss`)을 `HH:mm` 으로 자른다. null 이면 null. */
export function toHourMinute(value: string | null): string | null {
  return value === null ? null : value.slice(0, 5);
}
