"""
Carga datos de demostración en VetSys usando la API (no toca SQLite directamente).

Uso:
    1. Inicia el backend y completa el asistente de primer administrador.
    2. Define las credenciales de un usuario ADMIN:
         $env:VETSYS_SEED_USER = "tu_admin"
         $env:VETSYS_SEED_PASSWORD = "tu_contraseña"
    3. Ejecuta: python seed_demo.py

Si ya existen expedientes o productos, el script no los duplica.
"""
import json
import os
import urllib.error
import urllib.request
from datetime import date, timedelta

BASE_URL = os.environ.get("VETSYS_API_URL", "http://127.0.0.1:8000/api")
TOKEN = None


def api(method, path, data=None):
    body = json.dumps(data).encode("utf-8") if data is not None else None
    request = urllib.request.Request(BASE_URL + path, data=body, method=method)
    if data is not None:
        request.add_header("Content-Type", "application/json")
    if TOKEN:
        request.add_header("Authorization", "Bearer " + TOKEN)

    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            raw = response.read().decode("utf-8")
            return response.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as error:
        raw = error.read().decode("utf-8")
        try:
            detail = json.loads(raw).get("detail", raw)
        except Exception:
            detail = raw
        raise RuntimeError(f"{method} {path} -> HTTP {error.code}: {detail}") from error


def iniciar_sesion():
    global TOKEN
    username = (os.environ.get("VETSYS_SEED_USER") or "").strip()
    password = os.environ.get("VETSYS_SEED_PASSWORD") or ""
    if not username or not password:
        raise RuntimeError(
            "Define VETSYS_SEED_USER y VETSYS_SEED_PASSWORD con un usuario ADMIN. "
            "El script ya no usa credenciales predeterminadas."
        )
    status, data = api("POST", "/login", {"username": username, "password": password})
    if status != 200 or not data.get("token"):
        raise RuntimeError(f"No se pudo iniciar sesión con el usuario {username}")
    TOKEN = data["token"]


def obtener(path):
    status, data = api("GET", path)
    return data if status == 200 else []


def main():
    iniciar_sesion()
    hoy = date.today().isoformat()
    manana = (date.today() + timedelta(days=1)).isoformat()
    proxima_vacuna = (date.today() + timedelta(days=365)).isoformat()
    proxima_desparasitacion = (date.today() + timedelta(days=90)).isoformat()

    print("Conectado a", BASE_URL)

    # ------------------------------------------------------------------
    # 1. Pacientes
    # ------------------------------------------------------------------
    expedientes = obtener("/expedientes")
    if not expedientes:
        pacientes = [
            ("Juan", "Pérez", "555-1001", "Max", "Perro", "Golden Retriever", "M"),
            ("María", "Gómez", "555-1002", "Luna", "Gato", "Siamés", "H"),
            ("Carlos", "López", "555-1003", "Rocky", "Perro", "Bulldog", "M"),
            ("Ana", "Torres", "555-1004", "Milo", "Gato", "Mestizo", "M"),
        ]
        for nombre, apellido, telefono, mascota, especie, raza, sexo in pacientes:
            api("POST", "/expedientes", {
                "duenoNombre": nombre,
                "duenoApellido": apellido,
                "duenoTelefono": telefono,
                "duenoCorreo": "",
                "duenoDireccion": "",
                "mascotaNombre": mascota,
                "mascotaEspecie": especie,
                "mascotaRaza": raza,
                "mascotaSexo": sexo,
            })
        expedientes = obtener("/expedientes")
        print(f"Pacientes creados: {len(expedientes)}")
    else:
        print(f"Pacientes existentes: {len(expedientes)}")

    # ------------------------------------------------------------------
    # 2. Inventario
    # ------------------------------------------------------------------
    productos = obtener("/productos")
    if not productos:
        catalogo = [
            ("MED-001", "Amoxicilina 250 mg", 120.0, 30, "MEDICAMENTO", 85.0, 10),
            ("MED-002", "Meloxicam 2 ml", 180.0, 20, "MEDICAMENTO", 120.0, 8),
            ("ALI-001", "Alimento Premium Perro 3 kg", 320.0, 15, "ALIMENTO", 240.0, 5),
            ("ALI-002", "Alimento Gato 2 kg", 280.0, 12, "ALIMENTO", 210.0, 5),
            ("ACC-001", "Shampoo Antipulgas", 150.0, 8, "ACCESORIO", 95.0, 3),
            ("SERV-001", "Consulta General", 350.0, 999, "SERVICIOS", 0.0, 0),
            ("SERV-002", "Vacunación", 250.0, 999, "SERVICIOS", 0.0, 0),
        ]
        for codigo, nombre, precio, stock, categoria, compra, minimo in catalogo:
            api("POST", "/productos", {
                "codigo": codigo,
                "nombre": nombre,
                "precio": precio,
                "stock": stock,
                "categoria": categoria,
                "precioCompra": compra,
                "stockMinimo": minimo,
            })
        productos = obtener("/productos")
        print(f"Productos creados: {len(productos)}")
    else:
        print(f"Productos existentes: {len(productos)}")

    # ------------------------------------------------------------------
    # 3. Citas
    # ------------------------------------------------------------------
    citas = obtener("/citas")
    if not citas and len(expedientes) >= 3:
        for mascota, fecha, hora, tipo, motivo in [
            (expedientes[0], hoy, "10:00", "Consulta", "Revisión general"),
            (expedientes[1], hoy, "12:30", "Vacunacion", "Refuerzo de vacuna"),
            (expedientes[2], manana, "09:00", "Estetica", "Baño y corte"),
        ]:
            api("POST", "/citas", {
                "mascotaId": mascota["idMascota"],
                "paciente": mascota["mascotaNombre"],
                "fecha": fecha,
                "hora": hora,
                "tipo": tipo,
                "motivo": motivo,
            })
        print("Citas de ejemplo creadas: 3")
    else:
        print(f"Citas existentes: {len(citas)}")

    # ------------------------------------------------------------------
    # 4. Historial clínico del primer paciente
    # ------------------------------------------------------------------
    if expedientes:
        primer_paciente = expedientes[0]["idMascota"]

        consultas = obtener(f"/consultas/paciente/{primer_paciente}")
        if not consultas:
            api("POST", "/consultas", {
                "idPaciente": primer_paciente,
                "peso": 28.5,
                "temperatura": 38.4,
                "frecuenciaCardiaca": 95,
                "frecuenciaRespiratoria": 22,
                "motivo": "Revisión anual",
                "diagnostico": "Paciente clínicamente sano",
                "tratamiento": "Sin tratamiento. Continuar con alimentación habitual.",
                "fecha": hoy,
            })
            print("Consulta de ejemplo creada")

        vacunas = obtener(f"/vacunas/paciente/{primer_paciente}")
        if not vacunas:
            api("POST", "/vacunas", {
                "idPaciente": primer_paciente,
                "nombre": "Rabia",
                "fecha": hoy,
                "proximaDosis": proxima_vacuna,
                "notas": "Lote RAB-2026",
            })
            print("Vacuna de ejemplo creada")

        desparasitantes = obtener(f"/desparasitantes/paciente/{primer_paciente}")
        if not desparasitantes:
            api("POST", "/desparasitantes", {
                "idPaciente": primer_paciente,
                "nombre": "Praziquantel",
                "fecha": hoy,
                "proximaDosis": proxima_desparasitacion,
                "notas": "Lote PZ-2026",
            })
            print("Desparasitante de ejemplo creado")

    # ------------------------------------------------------------------
    # 5. Ventas de ejemplo
    # ------------------------------------------------------------------
    ventas = obtener("/ventas")
    if not ventas and productos:
        por_codigo = {p["codigo"]: p for p in productos}
        carrito = []
        if "MED-001" in por_codigo:
            carrito.append({"id": por_codigo["MED-001"]["id"], "cantidad": 2})
        if "SERV-001" in por_codigo:
            carrito.append({"id": por_codigo["SERV-001"]["id"], "cantidad": 1})

        if carrito:
            api("POST", "/ventas", {
                "idCliente": "Juan Pérez (Max)",
                "metodoPago": "Efectivo",
                "totalCobrado": 0,
                "fechaVenta": hoy,
                "productos": carrito,
            })
            print("Venta de ejemplo creada")

    print("\nDatos de demostración listos. Abre el frontend e inicia sesión con tu usuario ADMIN.")


if __name__ == "__main__":
    main()
