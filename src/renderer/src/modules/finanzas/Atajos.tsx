// Recurrentes › Atajos: el nombre estándar de lo que repites, con sus palabras clave, y «Unificar nombres».
// La interfaz no calcula nada: lista, guarda y borra por IPC (`finanzas:shortcuts.*`).
import { ArrowRight, Lightning, MagicWand, Plus, X } from '@phosphor-icons/react'
import { useRef, useState } from 'react'
import { formatDate } from '@shared/dates'
import { formatEur } from '@shared/money'
import { SHORTCUT_KEYWORDS_MAX, SHORTCUT_KEYWORD_MIN, type ShortcutTxType, type TxShortcut, type UnifyPreviewRow } from '@shared/modules/finanzas/shortcuts-types'
import { DataTable, type Column } from './components/DataTable'
import { Aviso, Button, Checkbox, ConfirmDialog, EmptyState, ErrorState, IconButton, Importe, LoadingState, Modal, MoneyField, SegmentedControl, Select, StatusBadge, Tag, TextArea, TextField } from '../../core/ui'
import { useApi, useApiMutation } from '../../lib/api'
import { useCatalog } from '../../lib/catalog'

const TIPO_TEXTO: Record<ShortcutTxType, string> = { EXPENSE: 'Gasto', INCOME: 'Ingreso' }

/** Contenido de la pestaña «Atajos». La cabecera y las pestañas las pone la página de Recurrentes. */
export function AtajosPanel({ nuevo, onNuevoCerrado }: { nuevo: boolean; onNuevoCerrado: () => void }) {
  const q = useApi('finanzas:shortcuts.list', [])
  const { accountName, categoryName, maps } = useCatalog()
  const [editando, setEditando] = useState<TxShortcut | 'nuevo' | null>(null)
  const [unificando, setUnificando] = useState<TxShortcut | null>(null)
  const abrirNuevo = nuevo && editando === null
  const cerrarForm = () => {
    setEditando(null)
    onNuevoCerrado()
  }

  if (q.isLoading) return <LoadingState filas={3} etiqueta="Cargando los atajos" />
  if (q.error || !q.data)
    return (
      <ErrorState
        titulo="No se han podido cargar los atajos"
        texto={q.error?.message ?? 'Inténtalo de nuevo.'}
        accion={
          <Button size="sm" onClick={() => q.refetch()}>
            Reintentar
          </Button>
        }
      />
    )
  const rows = q.data
  const columns: Column<TxShortcut>[] = [
    {
      key: 'name',
      header: 'Atajo',
      sort: (a) => a.name.toLowerCase(),
      cell: (a) => (
        <div className="min-w-40 py-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{a.name}</span>
            {!a.active && <Tag>Pausado</Tag>}
          </div>
          <div className="t-meta">
            {TIPO_TEXTO[a.type]}
            {a.merchant && ` · ${a.merchant}`}
            {a.txCount > 0 && ` · ${a.txCount} ${a.txCount === 1 ? 'movimiento' : 'movimientos'} con este nombre`}
          </div>
        </div>
      )
    },
    {
      key: 'keywords',
      header: 'Palabras clave',
      cell: (a) =>
        a.keywords.length === 0 ? (
          <span className="t-meta">Sin palabras clave</span>
        ) : (
          <ul className="flex flex-wrap gap-1" aria-label={`Palabras clave de ${a.name}`}>
            {a.keywords.map((k) => (
              <li key={k}>
                <Tag>{k}</Tag>
              </li>
            ))}
          </ul>
        )
    },
    {
      key: 'category',
      header: 'Categoría',
      soloAncho: true,
      sort: (a) => categoryName(a.categoryId),
      cell: (a) => (
        <span>
          {a.categoryId ? categoryName(a.categoryId) : <span className="text-ink-3">—</span>}
          {a.subcategoryId && <span className="t-meta"> · {maps.subcategory.get(a.subcategoryId)?.name ?? a.subcategoryId}</span>}
        </span>
      )
    },
    { key: 'account', header: 'Cuenta', soloAncho: true, cell: (a) => (a.accountId ? accountName(a.accountId) : <span className="text-ink-3">La elegida</span>) },
    {
      key: 'amount',
      header: 'Importe',
      align: 'right',
      sort: (a) => a.amountCents ?? -1,
      cell: (a) => (a.amountCents === null ? <span className="text-ink-3">—</span> : <Importe cents={a.type === 'INCOME' ? a.amountCents : -a.amountCents} />)
    },
    { key: 'rule', header: 'Recurrente', soloAncho: true, cell: (a) => (a.recurringId ? (maps.rule.get(a.recurringId)?.concept ?? a.recurringId) : <span className="text-ink-3">—</span>) },
    {
      key: 'unify',
      header: <span className="sr-only">Unificar</span>,
      cell: (a) => (
        <Button
          size="sm"
          icon={<MagicWand size={14} aria-hidden />}
          disabled={a.keywords.length === 0}
          title={a.keywords.length === 0 ? 'Añade palabras clave para buscar movimientos' : undefined}
          aria-label={`Unificar nombres de ${a.name}`}
          onClick={(e) => {
            e.stopPropagation()
            setUnificando(a)
          }}
        >
          Unificar nombres
        </Button>
      )
    }
  ]

  return (
    <div className="flex flex-col gap-6">
      <Aviso tono="info">
        <div className="font-semibold">Qué es un atajo</div>
        <p>
          Es el nombre estándar de un gasto o ingreso que repites («Mercadona», «Nómina»), con las palabras clave con las que lo escribes. Al teclear una palabra clave en un movimiento nuevo, se rellena solo con su categoría, cuenta e importe. «Unificar nombres» renombra los
          movimientos antiguos que coinciden.
        </p>
      </Aviso>
      <DataTable
        rows={rows}
        columns={columns}
        rowKey={(a) => a.id}
        onRowClick={(a) => setEditando(a)}
        initialSort={{ key: 'name', dir: 'asc' }}
        empty={
          <div className="card">
            <EmptyState
              icono={<Lightning size={24} aria-hidden />}
              titulo="Aún no tienes atajos"
              texto="Crea uno para los gastos que repites y deja de teclear la categoría, la cuenta y el importe cada vez."
              accion={
                <Button variant="primary" onClick={() => setEditando('nuevo')}>
                  Nuevo atajo
                </Button>
              }
            />
          </div>
        }
      />
      {rows.length > 0 && (
        <p className="t-meta flex items-center gap-1">
          <ArrowRight size={14} aria-hidden /> Pulsa una fila (o Intro) para editarla.
        </p>
      )}
      {(editando || abrirNuevo) && <AtajoForm atajo={editando && editando !== 'nuevo' ? editando : null} onClose={cerrarForm} />}
      {unificando && <UnificarNombres atajo={unificando} onClose={() => setUnificando(null)} />}
    </div>
  )
}

/* ======================= Alta y edición ======================= */
function AtajoForm({ atajo, onClose }: { atajo: TxShortcut | null; onClose: () => void }) {
  const { cat, categoryKind } = useCatalog()
  const [name, setName] = useState(atajo?.name ?? '')
  const [merchant, setMerchant] = useState(atajo?.merchant ?? '')
  const [type, setType] = useState<ShortcutTxType>(atajo?.type ?? 'EXPENSE')
  const [categoryId, setCategoryId] = useState(atajo?.categoryId ?? '')
  const [subcategoryId, setSubcategoryId] = useState(atajo?.subcategoryId ?? '')
  const [accountId, setAccountId] = useState(atajo?.accountId ?? '')
  const [amount, setAmount] = useState<number | null>(atajo?.amountCents ?? null)
  const [recurringId, setRecurringId] = useState(atajo?.recurringId ?? '')
  const [keywords, setKeywords] = useState<string[]>(atajo?.keywords ?? [])
  const [nueva, setNueva] = useState('')
  const [active, setActive] = useState(atajo?.active ?? true)
  const [notes, setNotes] = useState(atajo?.notes ?? '')
  const [error, setError] = useState<string | null>(null)
  const [borrar, setBorrar] = useState(false)
  const nombreRef = useRef<HTMLInputElement>(null)
  const save = useApiMutation('finanzas:shortcuts.save', { success: (r) => `Atajo guardado: ${r.name}`, silentError: true, onSuccess: onClose })
  const del = useApiMutation('finanzas:shortcuts.delete', { success: 'Atajo borrado', silentError: true, onSuccess: onClose })

  const categorias = (cat?.categories ?? []).filter((c) => categoryKind(c.id) === (type === 'INCOME' ? 'INCOME' : 'EXPENSE') && (c.active || c.id === categoryId))
  const subcategorias = (cat?.subcategories ?? []).filter((s) => s.categoryId === categoryId && (s.active || s.id === subcategoryId))
  const cuentas = (cat?.accounts ?? []).filter((a) => a.active || a.id === accountId)
  const recurrentes = (cat?.recurring ?? []).filter((r) => r.kind === type && (r.active || r.id === recurringId))
  const mala = nueva.trim().length > 0 && nueva.trim().length < SHORTCUT_KEYWORD_MIN

  const añadirClave = () => {
    const k = nueva.trim()
    if (k.length < SHORTCUT_KEYWORD_MIN) return
    if (keywords.length >= SHORTCUT_KEYWORDS_MAX) return setError(`Como mucho ${SHORTCUT_KEYWORDS_MAX} palabras clave por atajo.`)
    if (!keywords.some((x) => x.toLowerCase() === k.toLowerCase())) setKeywords([...keywords, k])
    setNueva('')
    setError(null)
  }
  const enviar = () => {
    setError(null)
    // Si hay una palabra clave a medias en el campo, también cuenta
    const pendiente = nueva.trim()
    const todas = pendiente.length >= SHORTCUT_KEYWORD_MIN && !keywords.some((x) => x.toLowerCase() === pendiente.toLowerCase()) ? [...keywords, pendiente] : keywords
    save.mutate(
      [
        {
          id: atajo?.id ?? null,
          name,
          merchant: merchant.trim() || null,
          type,
          categoryId: categoryId || null,
          subcategoryId: categoryId && subcategoryId ? subcategoryId : null,
          accountId: accountId || null,
          amountCents: amount,
          recurringId: recurringId || null,
          keywords: todas,
          active,
          notes: notes.trim() || null
        }
      ],
      { onError: (e) => setError(e.message) }
    )
  }

  return (
    <div data-module="finanzas" className="contents">
      <Modal
        titulo={atajo ? `Editar ${atajo.name}` : 'Nuevo atajo'}
        descripcion="El nombre estándar es la descripción que tendrá el movimiento."
        ancho="lg"
        inicial={nombreRef}
        onCerrar={onClose}
        pie={
          <>
            {atajo && (
              <Button variant="danger" className="mr-auto" onClick={() => (setError(null), setBorrar(true))}>
                Borrar
              </Button>
            )}
            <Button variant="ghost" onClick={onClose}>
              Cancelar
            </Button>
            <Button variant="accent" cargando={save.isPending} onClick={enviar}>
              Guardar
            </Button>
          </>
        }
      >
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            enviar()
          }}
        >
          {error && <Aviso tono="error">{error}</Aviso>}
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField ref={nombreRef} label="Nombre estándar" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej.: Mercadona" autoComplete="off" maxLength={200} />
            <TextField label="Comercio (opcional)" value={merchant} onChange={(e) => setMerchant(e.target.value)} autoComplete="off" maxLength={200} />
          </div>
          <SegmentedControl
            label="Tipo"
            value={type}
            onChange={(v) => {
              setType(v)
              setCategoryId('')
              setSubcategoryId('')
              setRecurringId('')
            }}
            opciones={[
              { id: 'EXPENSE', texto: 'Gasto' },
              { id: 'INCOME', texto: 'Ingreso' }
            ]}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label="Categoría"
              value={categoryId}
              onChange={(e) => {
                setCategoryId(e.target.value)
                setSubcategoryId('')
              }}
            >
              <option value="">Sin categoría</option>
              {(cat?.groups ?? [])
                .filter((g) => g.kind === (type === 'INCOME' ? 'INCOME' : 'EXPENSE'))
                .map((g) => (
                  <optgroup key={g.id} label={g.name}>
                    {categorias
                      .filter((c) => c.groupId === g.id)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </optgroup>
                ))}
            </Select>
            <Select label="Subcategoría (opcional)" value={subcategoryId} disabled={!categoryId} onChange={(e) => setSubcategoryId(e.target.value)}>
              <option value="">—</option>
              {subcategorias.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
            <Select label="Cuenta" value={accountId} onChange={(e) => setAccountId(e.target.value)} ayuda="Vacía, se queda la que esté elegida en el formulario.">
              <option value="">La que esté elegida</option>
              {cuentas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
            <MoneyField label="Importe habitual (opcional)" value={amount} onChange={setAmount} placeholder="—" ayuda="En positivo; el signo lo da el tipo." />
            <Select label="Recurrente (opcional)" className="sm:col-span-2" value={recurringId} onChange={(e) => setRecurringId(e.target.value)} ayuda="El movimiento nuevo queda enlazado a este recurrente.">
              <option value="">Ninguno</option>
              {recurrentes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.concept}
                  {r.active ? '' : ' (pausado)'}
                </option>
              ))}
            </Select>
          </div>

          <section aria-label="Palabras clave" className="border-t border-line pt-4">
            <h3 className="t-card-title mb-1">Palabras clave</h3>
            <p className="t-label mb-3">Lo que escribes para llegar a este atajo. No distinguen mayúsculas ni acentos y cada una solo puede estar en un atajo.</p>
            {keywords.length > 0 && (
              <ul className="mb-3 flex flex-wrap gap-2" aria-label="Palabras clave actuales">
                {keywords.map((k) => (
                  <li key={k}>
                    <Tag className="!pr-1">
                      {k}
                      <IconButton variant="ghost" size="sm" className="!size-6 !min-w-0" etiqueta={`Quitar la palabra clave ${k}`} icono={<X size={12} weight="bold" />} onClick={() => setKeywords(keywords.filter((x) => x !== k))} />
                    </Tag>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-start gap-2">
              <TextField
                className="flex-1"
                label="Nueva palabra clave"
                tamano="sm"
                value={nueva}
                onChange={(e) => setNueva(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.preventDefault(), añadirClave())
                }}
                error={mala ? `Mínimo ${SHORTCUT_KEYWORD_MIN} letras.` : undefined}
                autoComplete="off"
                maxLength={100}
              />
              <Button size="sm" className="mt-6" icon={<Plus size={14} weight="bold" aria-hidden />} disabled={nueva.trim().length < SHORTCUT_KEYWORD_MIN} onClick={añadirClave}>
                Añadir
              </Button>
            </div>
          </section>

          <div className="grid gap-4 border-t border-line pt-4">
            <Checkbox checked={active} onChange={setActive} label="Activo" ayuda="Pausado, no sale en las sugerencias del movimiento nuevo." />
            <TextArea label="Notas (opcional)" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </form>
      </Modal>
      {borrar && atajo && (
        <ConfirmDialog
          titulo="¿Borrar el atajo?"
          texto="Los movimientos que ya tienen este nombre se quedan como están: solo desaparece el atajo y sus palabras clave."
          confirmar="Borrar atajo"
          onCancelar={() => setBorrar(false)}
          onConfirmar={() => (setBorrar(false), del.mutate([atajo.id], { onError: (e) => setError(e.message) }))}
        />
      )}
    </div>
  )
}

/* ======================= Unificar nombres ======================= */
function UnificarNombres({ atajo, onClose }: { atajo: TxShortcut; onClose: () => void }) {
  const { accountName } = useCatalog()
  // Sin caché: la vista previa tiene que ser la de ahora mismo
  const q = useApi('finanzas:shortcuts.unifyPreview', [atajo.id], { staleTime: 0, gcTime: 0 })
  const [desmarcados, setDesmarcados] = useState<Set<string>>(new Set())
  const aplicar = useApiMutation('finanzas:shortcuts.unifyApply', {
    success: (r) => `${r.updated} ${r.updated === 1 ? 'movimiento unificado' : 'movimientos unificados'}${r.skipped > 0 ? ` (${r.skipped} ya no coincidían)` : ''}`,
    onSuccess: onClose
  })
  const filas: UnifyPreviewRow[] = q.data?.rows ?? []
  const marcados = filas.filter((r) => !desmarcados.has(r.txId))
  const alternar = (id: string) =>
    setDesmarcados((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const todos = filas.length > 0 && marcados.length === filas.length
  const unificar = () => aplicar.mutate([{ shortcutId: atajo.id, txIds: marcados.map((r) => r.txId) }])

  return (
    <div data-module="finanzas" className="contents">
      <Modal
        titulo={`Unificar nombres: ${atajo.name}`}
        descripcion="Busca los movimientos que coinciden con las palabras clave del atajo y les pone su nombre."
        ancho="xl"
        onCerrar={onClose}
        pie={
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancelar
            </Button>
            <Button variant="accent" disabled={marcados.length === 0} cargando={aplicar.isPending} onClick={unificar}>
              {marcados.length === 1 ? 'Unificar 1 movimiento' : `Unificar ${marcados.length} movimientos`}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Aviso tono="info">Solo cambian la descripción y el comercio. Los importes, las fechas, las cuentas, las categorías y los estados se quedan como están.</Aviso>
          {q.isLoading && <LoadingState filas={3} etiqueta="Buscando movimientos que coinciden" />}
          {q.error && <ErrorState titulo="No se ha podido preparar la vista previa" texto={q.error.message} accion={<Button size="sm" onClick={() => q.refetch()}>Reintentar</Button>} />}
          {q.data && (
            <>
              <p className="t-label" role="status">
                {filas.length === 0 ? 'No hay movimientos que unificar.' : `${filas.length} ${filas.length === 1 ? 'movimiento coincide' : 'movimientos coinciden'}.`}
                {q.data.skipped > 0 && ` ${q.data.skipped} ${q.data.skipped === 1 ? 'se omite' : 'se omiten'} (transferencias, inversiones o con el nombre ya estándar).`}
              </p>
              {filas.length > 0 && (
                <div className="max-h-[50vh] overflow-auto r-control border border-line">
                  <table className="table" data-density="compact" aria-label="Movimientos que se renombrarían">
                    <thead>
                      <tr>
                        <th scope="col" className="w-10">
                          <input
                            type="checkbox"
                            className="checkbox"
                            aria-label="Marcar o desmarcar todos"
                            checked={todos}
                            onChange={() => setDesmarcados(todos ? new Set(filas.map((r) => r.txId)) : new Set())}
                          />
                        </th>
                        <th scope="col">Fecha</th>
                        <th scope="col">Cuenta</th>
                        <th scope="col" style={{ textAlign: 'right' }}>
                          Importe
                        </th>
                        <th scope="col">Texto actual</th>
                        <th scope="col">
                          <span aria-hidden>→</span>
                          <span className="sr-only">Texto nuevo</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filas.map((r) => {
                        const cambiaComercio = (r.merchant ?? '') !== (r.newMerchant ?? '')
                        return (
                          <tr key={r.txId}>
                            <td>
                              <input
                                type="checkbox"
                                className="checkbox"
                                aria-label={`Unificar «${r.description}» del ${formatDate(r.date)}`}
                                checked={!desmarcados.has(r.txId)}
                                onChange={() => alternar(r.txId)}
                              />
                            </td>
                            <td className="tnum">{formatDate(r.date)}</td>
                            <td>{accountName(r.accountId)}</td>
                            <td className="tnum text-right">{formatEur(r.amountCents, { sign: true })}</td>
                            <td className="min-w-40">
                              <div className="text-ink-2">{r.description}</div>
                              {cambiaComercio && <div className="t-meta">Comercio: {r.merchant ?? '—'}</div>}
                            </td>
                            <td className="min-w-40">
                              <div className="font-semibold">{r.newDescription}</div>
                              {cambiaComercio && <div className="t-meta">Comercio: {r.newMerchant ?? '—'}</div>}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {filas.length > 0 && marcados.length < filas.length && <StatusBadge tono="info">{filas.length - marcados.length} sin marcar: no se tocan</StatusBadge>}
            </>
          )}
        </div>
      </Modal>
    </div>
  )
}
