/** Returns a code only after `required` identical consecutive reads; any other read resets the streak. */
export function createReadConfirmer(required = 2): (code: string | null) => string | null {
  let last: string | null = null;
  let streak = 0;
  return (code) => {
    if (!code) { last = null; streak = 0; return null; }
    streak = code === last ? streak + 1 : 1;
    last = code;
    if (streak >= required) { last = null; streak = 0; return code; }
    return null;
  };
}
