<h2>Setup</h2>

Liferay dxp-2025.q1.22-lts  
JDK 21  
Supabase

Es necesario tener Liferay descargado y el bundle descomprimido en la carpeta `bundles/` del workspace.

**Crear el proyecto en Supabase y ejecutar el script SQL incluido en:**  
`client-extensions/formulario-solicitudes/supabase-setup.sql`

**Sustituir las credenciales en `assets/index.js`:**
```js
const SUPABASE_URL = 'tu-project-url';
const SUPABASE_ANON_KEY = 'tu-anon-key';
```

**Ejecutar el deploy desde la raíz del workspace:**

**Añadir el widget en el portal de Liferay en localhost:8080 editando la página como administrador.**

<img width="387" height="245" alt="image" src="https://github.com/user-attachments/assets/9bbce9c3-a9bd-46da-8426-b6f08f99e545" /><br>
<img width="1190" height="463" alt="image" src="https://github.com/user-attachments/assets/66d21474-2764-4ee7-ba9d-5d86f9436788" /><br><br>

**Arrastrar el widget "Formulario Solicitudes (Supabase)" desde la sección Client Extensions.**

<img width="269" height="350" alt="image" src="https://github.com/user-attachments/assets/110a2f7a-a25d-41d6-b184-5b2808eb4202" /><br>
![img.png](client-extensions/formulario-solicitudes/img.png)


<h2>Decisiones técnicas</h2>

He implementado el ejercicio como una **Custom Element Client Extension** en vanilla JavaScript, sin frameworks, ya que el backend objetivo es Supabase (externo a Liferay) y no se necesita ningún módulo OSGi.

Para evitar duplicados en el reintento, el widget genera un `client_request_id` (UUID) por cada intento de envío y usa `upsert` con `onConflict: 'client_request_id'`. Así, si el usuario pulsa Reintentar tras un error, Supabase ignora el insert duplicado.

La autenticación con Supabase se resuelve mediante políticas RLS con rol `anon`, ya que el email es un campo del formulario y no hay login de Supabase Auth. Esto simplifica la implementación para el contexto del ejercicio.

El wrapper `liferayFetch` usa `Liferay.Util.fetch` cuando está disponible en el portal, y hace fallback a `fetch` nativo, siguiendo las reglas del workspace.

<h2>Limitaciones</h2>

Al no usar Supabase Auth, las políticas RLS están configuradas para el rol `anon`, lo que significa que cualquier usuario que conozca la `anon key` podría leer todos los registros. En un entorno real se implementaría autenticación para restringir el acceso por usuario.

Las credenciales de Supabase están hardcodeadas en `index.js`. En producción deberían inyectarse en tiempo de build o mediante variables de entorno.