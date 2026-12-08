export function messageContinuation({ page, items, pageSize, resume, saved, completeHead, more }) {
  const has = (id) => Boolean(id && items.some((item) => item.id === id));
  if (resume) {
    // Resume only when the old tail still appears on the expected source page.
    if (!has(resume.tail)) return { page: 1, resume: null };
    return more ? { page: page + 1, resume: null } : null;
  }
  if (has(completeHead)) return null;
  if (page === 0 && more && saved?.count >= pageSize * 2 && saved.tail) {
    const overlap = items.findIndex(({ id }) => id === saved.head);
    if (overlap >= 0) {
      const expectedTailPage = Math.floor((saved.count + overlap - 1) / pageSize);
      if (expectedTailPage > 1) return { page: expectedTailPage, resume: { tail: saved.tail } };
    }
  }
  return more ? { page: page + 1, resume: null } : null;
}
