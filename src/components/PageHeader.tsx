/** The top of every staff page: title, a line on what the page is for, and its main actions. */
export function PageHeader({ title, description, actions }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <header className="ph">
      <div className="ph-text">
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="ph-actions">{actions}</div>}
    </header>
  );
}

/** While a page's data loads. */
export function PageLoading() {
  return (
    <main className="page" aria-busy="true" aria-label="Loading">
      <div className="skel skel-title" />
      <div className="skel skel-card" />
      <div className="skel skel-card short" />
    </main>
  );
}
