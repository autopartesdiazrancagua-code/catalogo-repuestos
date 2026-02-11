import { useEffect, useState } from "react";
import { supabase } from "./supabaseClient";
import Login from "./Login";

export default function App() {
  const [session, setSession] = useState(null);
  const [loadingSession, setLoadingSession] = useState(true);
  const [q, setQ] = useState("");
  const [results, setResults] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");

  // Nuevo producto
  const [newSku, setNewSku] = useState("");
  const [newName, setNewName] = useState("");

  // Agregar codigo
  const [codeType, setCodeType] = useState("OEM");
  const [codeValue, setCodeValue] = useState("");
  const [codeRef, setCodeRef] = useState("");

  // Agregar aplicacion
  const [appBrand, setAppBrand] = useState("");
  const [appModel, setAppModel] = useState("");
  const [appEngine, setAppEngine] = useState("");
  const [appYearFrom, setAppYearFrom] = useState("");
  const [appYearTo, setAppYearTo] = useState("");

  // Modal ZPL
  const [showZplModal, setShowZplModal] = useState(false);
  const [zplText, setZplText] = useState("");
  const [copyMsg, setCopyMsg] = useState("");

  const friendlyError = (error) => {
    if (!error) return "";
    const m = error.message || String(error);

    if (m.toLowerCase().includes("duplicate key") || m.toLowerCase().includes("unique")) {
      return "Ya existe (duplicado).";
    }
    return m;
  };

  const zplSafe = (value, maxLen = 40) => {
    return String(value || "")
      .replace(/[\^~\\]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen);
  };

  const buildLabelZpl = (product) => {
    const primaryCode = (product.codes || []).find((c) => c.is_primary) || null;
    const barcodeValue = zplSafe(primaryCode?.code || product.sku || "", 28);
    const sku = zplSafe(product.sku, 24);
    const name = zplSafe(product.name, 32);
    const ref = zplSafe(primaryCode?.ref || "-", 18);

    return [
      "^XA",
      "^PW400",
      "^LL240",
      "^LH0,0",
      "^CF0,24",
      `^FO16,16^A0N,34,34^FD${sku}^FS`,
      `^FO16,58^A0N,22,22^FD${name}^FS`,
      `^FO16,86^A0N,20,20^FDREF: ${ref}^FS`,
      "^BY2,2,58",
      `^FO16,112^BCN,58,N,N,N^FD${barcodeValue}^FS`,
      `^FO16,180^A0N,20,20^FD${barcodeValue}^FS`,
      "^XZ",
    ].join("\n");
  };

  const printLabel = () => {
    if (!selected) return;
    const zpl = buildLabelZpl(selected);
    setZplText(zpl);
    setCopyMsg("");
    setShowZplModal(true);
  };

  const copyZpl = async () => {
    try {
      await navigator.clipboard.writeText(zplText);
      setCopyMsg("ZPL copiado al portapapeles.");
    } catch {
      setCopyMsg("No se pudo copiar automaticamente. Copialo manualmente.");
    }
  };

  const search = async () => {
    setMsg("");
    setLoading(true);

    if (!q.trim()) {
      const { data, error } = await supabase
        .from("products")
        .select("id, sku, name, created_at")
        .order("created_at", { ascending: false })
        .limit(20);

      setLoading(false);
      if (error) return setMsg("Error: " + friendlyError(error));
      setResults(data || []);
      return;
    }

    const term = q.trim();

    const { data: pData, error: pErr } = await supabase
      .from("products")
      .select("id, sku, name, created_at")
      .or(`sku.ilike.%${term}%,name.ilike.%${term}%`)
      .order("created_at", { ascending: false })
      .limit(50);

    if (pErr) {
      setLoading(false);
      return setMsg("Error: " + friendlyError(pErr));
    }

    const { data: cData, error: cErr } = await supabase
      .from("product_codes")
      .select("product_id")
      .ilike("code", `%${term}%`)
      .limit(200);

    if (cErr) {
      setLoading(false);
      return setMsg("Error: " + friendlyError(cErr));
    }

    const idsFromCodes = [...new Set((cData || []).map((x) => x.product_id))];

    let codeProducts = [];
    if (idsFromCodes.length > 0) {
      const { data: byIds, error: byIdsErr } = await supabase
        .from("products")
        .select("id, sku, name, created_at")
        .in("id", idsFromCodes)
        .limit(50);

      if (byIdsErr) {
        setLoading(false);
        return setMsg("Error: " + friendlyError(byIdsErr));
      }
      codeProducts = byIds || [];
    }

    const map = new Map();
    (pData || []).forEach((p) => map.set(p.id, p));
    codeProducts.forEach((p) => map.set(p.id, p));

    setResults(Array.from(map.values()));
    setLoading(false);
  };

  useEffect(() => {
    let mounted = true;

    const loadSession = async () => {
      const { data } = await supabase.auth.getSession();
      if (!mounted) return;
      setSession(data?.session ?? null);
      setLoadingSession(false);
    };

    loadSession();

    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!session) return;
    search();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const openProduct = async (p) => {
    setMsg("");

    const [{ data: codes, error: e1 }, { data: apps, error: e2 }] = await Promise.all([
      supabase
        .from("product_codes")
        .select("id, code_type, code, ref, is_primary, created_at")
        .eq("product_id", p.id)
        .order("created_at", { ascending: true }),
      supabase
        .from("product_applications")
        .select("id, vehicle_brand, model, engine, year_from, year_to, created_at")
        .eq("product_id", p.id)
        .order("created_at", { ascending: true }),
    ]);

    if (e1) return setMsg("Error: " + friendlyError(e1));
    if (e2) return setMsg("Error: " + friendlyError(e2));

    setSelected({
      ...p,
      codes: codes || [],
      apps: apps || [],
    });

    setCodeType("OEM");
    setCodeValue("");
    setCodeRef("");
    setAppBrand("");
    setAppModel("");
    setAppEngine("");
    setAppYearFrom("");
    setAppYearTo("");
  };

  const createProduct = async () => {
    setMsg("");
    if (!newSku.trim() || !newName.trim()) {
      setMsg("Completa SKU y Nombre para crear.");
      return;
    }

    const { data, error } = await supabase
      .from("products")
      .insert([{ sku: newSku.trim(), name: newName.trim() }])
      .select("id, sku, name, created_at")
      .single();

    if (error) return setMsg("Error: " + friendlyError(error));

    setNewSku("");
    setNewName("");
    await search();
    if (data) await openProduct(data);
  };

  const addCode = async () => {
    if (!selected) return;

    if (!codeValue.trim() || !codeRef.trim()) {
      alert("Completa Codigo y Ref (FIAT/GMB/AIRTEX...)");
      return;
    }

    const { error } = await supabase.from("product_codes").insert([
      {
        product_id: selected.id,
        code_type: codeType,
        code: codeValue.trim(),
        ref: codeRef.trim(),
        is_primary: false,
      },
    ]);

    if (error) {
      alert("Error: " + friendlyError(error));
      return;
    }

    await openProduct(selected);
  };

  const setPrimaryCode = async (codeRow) => {
    if (!selected) return;

    const { error: e1 } = await supabase
      .from("product_codes")
      .update({ is_primary: false })
      .eq("product_id", selected.id)
      .eq("code_type", codeRow.code_type);

    if (e1) return alert("Error: " + friendlyError(e1));

    const { error: e2 } = await supabase
      .from("product_codes")
      .update({ is_primary: true })
      .eq("id", codeRow.id);

    if (e2) return alert("Error: " + friendlyError(e2));

    await openProduct(selected);
  };

  const deleteCode = async (codeId) => {
    if (!selected) return;
    if (!confirm("Eliminar este codigo?")) return;

    const { error } = await supabase.from("product_codes").delete().eq("id", codeId);
    if (error) return alert("Error: " + friendlyError(error));

    await openProduct(selected);
  };

  const addApplication = async () => {
    if (!selected) return;

    if (!appBrand.trim() || !appModel.trim()) {
      alert("Completa Marca y Modelo.");
      return;
    }

    const yearFrom = appYearFrom.trim() ? parseInt(appYearFrom.trim(), 10) : null;
    const yearTo = appYearTo.trim() ? parseInt(appYearTo.trim(), 10) : null;

    if (appYearFrom.trim() && isNaN(yearFrom)) return alert("Ano desde invalido");
    if (appYearTo.trim() && isNaN(yearTo)) return alert("Ano hasta invalido");

    const { error } = await supabase.from("product_applications").insert([
      {
        product_id: selected.id,
        vehicle_brand: appBrand.trim(),
        model: appModel.trim(),
        engine: appEngine.trim() || null,
        year_from: yearFrom,
        year_to: yearTo,
      },
    ]);

    if (error) {
      alert("Error: " + friendlyError(error));
      return;
    }

    await openProduct(selected);
  };

  const deleteApplication = async (appId) => {
    if (!selected) return;
    if (!confirm("Eliminar esta aplicacion?")) return;

    const { error } = await supabase.from("product_applications").delete().eq("id", appId);
    if (error) return alert("Error: " + friendlyError(error));

    await openProduct(selected);
  };

  const signOut = async () => {
    await supabase.auth.signOut();
  };

  if (loadingSession) {
    return <div className="app-shell">Cargando...</div>;
  }

  if (!session) {
    return <Login />;
  }

  return (
    <div className="app-shell app-shell-with-topbar">
      <div className="topbar">
        <div className="brand-logo">
          <img src="/logo.png" alt="logo" height="34" />
        </div>

        <div className="brand-center">
          <div className="brand-title">AUTOPARTESDIAZ</div>
          <div className="brand-subtitle">Catálogo Repuestos</div>
        </div>

        <div className="topbar-right">
          <button className="btn btn-inline" onClick={signOut}>
            Cerrar sesión
          </button>
        </div>
      </div>

      <div className="toolbar">
        <input
          className="input input-main"
          placeholder="Buscar por Codigo, SKU o Descripcion..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => (e.key === "Enter" ? search() : null)}
        />
        <button className="btn btn-primary" onClick={search}>
          Buscar
        </button>
      </div>

      <div className="new-product-row">
        <b>Nuevo:</b>
        <input
          className="input input-sku"
          placeholder="SKU"
          value={newSku}
          onChange={(e) => setNewSku(e.target.value)}
        />
        <input
          className="input input-name"
          placeholder="Nombre"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
        />
        <button className="btn btn-primary" onClick={createProduct}>
          Crear
        </button>
        {msg ? <span className="msg">{msg}</span> : null}
      </div>

      <div className="main-grid">
        <div className="panel panel-results">
          <b>Resultados</b>
          <div className="results-list">
            {loading ? <div>Buscando...</div> : null}
            {!loading && results.length === 0 ? <div>No hay resultados.</div> : null}

            {results.map((p) => (
              <button
                key={p.id}
                onClick={() => openProduct(p)}
                className={`result-item ${selected?.id === p.id ? "result-item-active" : ""}`}
              >
                <div className="result-sku">{p.sku}</div>
                <div className="result-name">{p.name}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="panel panel-detail">
          {!selected ? (
            <div>Selecciona un producto para ver la ficha.</div>
          ) : (
            <>
              <div className="detail-header">
                <div>
                  <div className="detail-title">
                    {selected.sku} - {selected.name}
                  </div>
                  <div className="detail-id">ID: {selected.id}</div>
                </div>
                <button className="btn btn-primary" onClick={printLabel}>
                  Imprimir etiqueta
                </button>
              </div>

              <hr className="divider" />

              <h3 className="section-title">Codigos</h3>

              <div className="form-row">
                <select
                  value={codeType}
                  onChange={(e) => setCodeType(e.target.value)}
                  className="input input-select"
                >
                  <option value="OEM">OEM</option>
                  <option value="PROVEEDOR">PROVEEDOR</option>
                </select>

                <input
                  className="input input-code"
                  placeholder="Codigo"
                  value={codeValue}
                  onChange={(e) => setCodeValue(e.target.value)}
                />

                <input
                  className="input input-ref"
                  placeholder="Marca/Proveedor (FIAT, GMB...)"
                  value={codeRef}
                  onChange={(e) => setCodeRef(e.target.value)}
                />

                <button className="btn btn-primary" onClick={addCode}>
                  + Agregar
                </button>
              </div>

              {selected.codes.length === 0 ? (
                <div className="empty-hint">Aun no hay codigos.</div>
              ) : (
                <table width="100%" cellPadding="8" className="table">
                  <thead>
                    <tr>
                      <th>Tipo</th>
                      <th>Codigo</th>
                      <th>Ref</th>
                      <th>Principal</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.codes.map((c) => (
                      <tr key={c.id}>
                        <td>{c.code_type}</td>
                        <td>{c.code}</td>
                        <td>{c.ref}</td>
                        <td>
                          {c.is_primary ? (
                            <b>OK</b>
                          ) : (
                            <button className="btn btn-inline" onClick={() => setPrimaryCode(c)}>
                              Hacer principal
                            </button>
                          )}
                        </td>
                        <td>
                          <button className="btn btn-inline" onClick={() => deleteCode(c.id)}>
                            Eliminar
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              <hr className="divider" />

              <h3 className="section-title">Aplicaciones</h3>

              <div className="form-row">
                <input
                  className="input input-brand"
                  placeholder="Marca (FIAT/VW...)"
                  value={appBrand}
                  onChange={(e) => setAppBrand(e.target.value)}
                />
                <input
                  className="input input-model"
                  placeholder="Modelo (Fiorino...)"
                  value={appModel}
                  onChange={(e) => setAppModel(e.target.value)}
                />
                <input
                  className="input input-engine"
                  placeholder="Motor (1.7 Diesel...)"
                  value={appEngine}
                  onChange={(e) => setAppEngine(e.target.value)}
                />
                <input
                  className="input input-year"
                  placeholder="Desde"
                  value={appYearFrom}
                  onChange={(e) => setAppYearFrom(e.target.value)}
                />
                <input
                  className="input input-year"
                  placeholder="Hasta"
                  value={appYearTo}
                  onChange={(e) => setAppYearTo(e.target.value)}
                />

                <button className="btn btn-primary" onClick={addApplication}>
                  + Agregar
                </button>
              </div>

              {selected.apps.length === 0 ? (
                <div className="empty-hint">Aun no hay aplicaciones.</div>
              ) : (
                <table width="100%" cellPadding="8" className="table">
                  <thead>
                    <tr>
                      <th>Marca</th>
                      <th>Modelo</th>
                      <th>Motor</th>
                      <th>Anos</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.apps.map((a) => (
                      <tr key={a.id}>
                        <td>{a.vehicle_brand}</td>
                        <td>{a.model}</td>
                        <td>{a.engine || ""}</td>
                        <td>
                          {a.year_from || ""} {a.year_to ? "- " + a.year_to : ""}
                        </td>
                        <td>
                          <button className="btn btn-inline" onClick={() => deleteApplication(a.id)}>
                            Eliminar
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </div>
      </div>

      {showZplModal ? (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.45)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 9999,
          }}
          onClick={() => setShowZplModal(false)}
        >
          <div
            style={{
              width: "min(900px, 92vw)",
              maxHeight: "85vh",
              background: "#fff",
              borderRadius: 8,
              padding: 16,
              boxSizing: "border-box",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ marginTop: 0 }}>ZPL etiqueta 50x30 mm</h3>
            <textarea
              readOnly
              value={zplText}
              style={{
                width: "100%",
                minHeight: 260,
                resize: "vertical",
                fontFamily: "monospace",
                fontSize: 13,
                boxSizing: "border-box",
              }}
            />
            <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
              <button className="btn btn-primary" onClick={copyZpl}>
                Copiar
              </button>
              <button className="btn" onClick={() => setShowZplModal(false)}>
                Cerrar
              </button>
              {copyMsg ? <span className="msg">{copyMsg}</span> : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
