/** Checks every 50 ms until the condition holds. Use it in hooks, which have room to wait. */
export async function until(condition: () => Promise<boolean>): Promise<void> {
  while (!(await condition())) {
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  }
}
