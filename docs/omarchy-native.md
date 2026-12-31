# Opensky en la barra de Omarchy

Experimento optativo para Omarchy 4.6.3 y Hyprland. Requiere Quickshell. No sustituye la instalación estable ni configura Waybar. La validación física del ciclo local se limitó a abrir Folio. Mientras WanGP genere vídeo, limita el trabajo a las pruebas offline. No actives voz, modelos, captura ni entrada.

## Qué cambia

El [plugin](../packaging/omarchy/opensky.local/BarWidget.qml) usa el proceso de la barra. Abre un `KeyboardPanel` en la salida enfocada y pide un proceso Node por petición mediante `Quickshell.Io.Process`. No arranca Electron, un demonio ni un servidor de red. No hay conversación persistente entre peticiones. Abrir y cerrar el panel sin enviar nada no inicia Node.

- Pulsa el icono o usa `omarchy-shell shell summon opensky.local`. Escribe y pulsa Intro. Se mantienen los espacios de `type`. El envío espera a que el panel se cierre y Hyprland devuelva el foco a la ventana original en la misma salida y workspace. Un instante sin ventana enfocada durante el cierre permite esperar ese retorno. Si cambia la ventana, la salida o el workspace, la orden se cancela. Para desplazar o hacer clic en la posición actual, coloca antes el puntero dentro de la ventana objetivo.
- Pulsa el micrófono para dictar en español. La segunda pulsación termina la grabación y pide la transcripción. Revísala y pulsa Intro para enviarla. Detener descarta la toma. No hay escucha automática, aprobación por voz ni síntesis de voz.
- Esc cierra el panel o cancela si está ocupado. Con el panel oculto, usa el cuadrado de la barra o el atajo de emergencia. Esc en el diálogo rechaza la propuesta. Una acción ya entregada no se puede deshacer.
- Una respuesta se abre solo en el destino original. Si cambió, consulta el icono en la pantalla de origen. Los resultados son texto plano, incluidas las marcas con coordenadas. El modelo puede equivocarse sobre el resultado de una acción.
- Los comandos exactos de la CLI, como `type  Hola`, `scroll down` y `open files`, no necesitan Ollama. Las frases en español que el motor no reconozca como comandos locales usan el modelo. Una orden directa puede producir entrada sin otra pregunta. El atajo Linux `open browser` abre una URL externa y se rechaza en esta edición. Las aplicaciones iniciadas conservan su propia política de red.
- La [CLI original](cli.md) sigue siendo de texto y conserva su revisión por terminal. Para flujos, navegador integrado, números, grabación de pantalla, portapapeles de imagen y marcas gráficas, usa [Electron](linux.md) por separado. No hay cambio automático de motor ni de proveedor.

## Instalación manual después de las pruebas de laboratorio

Desde la raíz de la rama de trabajo, usa Node 24 y las dependencias revisadas del proyecto. Comprueba con `node -v` y `node scripts/check-lockfile.js`. No reinstales si ya están disponibles. El ejecutable configurado debe ser el binario real de Node, no un shim que elija otra versión. En esta máquina el Node predeterminado era 26.15.1. Se utilizó el binario independiente 24.24.0 ya presente, sin ejecutar scripts del laboratorio.

Se necesitan `hyprctl`, `grim`, `wtype`, `wlrctl`, `pw-record`, Python del sistema con PyGObject y GTK 4. La sesión de la barra tiene que encontrar los auxiliares en PATH. Comprueba la presencia de la aplicación antes de probar su atajo. Por ejemplo, `gnome-calculator` no se encontró durante la auditoría. No se instalaron paquetes.

Estos comandos opcionales copian solo el plugin y usan la API de la barra para guardar ubicación y ejecutable en la configuración de usuario. No se ejecutaron sobre la sesión real. No sobrescribas una instalación anterior. Conserva el checkout en su lugar.

```bash
(
  set -eu
  test "$(node -p 'process.versions.node.split(".")[0]')" = 24
  node scripts/check-lockfile.js
  plugin=packaging/omarchy/opensky.local
  destino="$HOME/.config/omarchy/plugins/opensky.local"
  omarchy plugin validate "$plugin"
  mkdir -p "$HOME/.config/omarchy/plugins"
  mkdir "$destino"
  cp -R "$plugin/." "$destino/"
  omarchy-shell shell rescanPlugins
  omarchy plugin enable opensky.local --section right
  omarchy bar set opensky.local project "$PWD"
  omarchy bar set opensky.local node "$(node -p 'process.execPath')"
  omarchy-shell opensky.local stop
)
```

Antes de probar entrada, consulta `omarchy menu keybindings --print`. Si están libres, añade manualmente solo estas líneas en `~/.config/hypr/bindings.lua`. Si hay conflicto elige combinaciones libres. No reemplaces el Stop de Electron.

```lua
o.bind("SUPER + CTRL + ALT + O", "Abrir Opensky local", "omarchy-shell shell summon opensky.local")
o.bind("SUPER + CTRL + ALT + ESCAPE", "Detener Opensky local", "omarchy-shell opensky.local stop")
```

Después de editar, ejecuta `hyprctl reload` y `hyprctl configerrors`. Prueba la parada por teclado y por icono antes de cualquier acción.

### Servicios locales

El adaptador usa exclusivamente Ollama en `127.0.0.1:11434` con `qwen3-vl:4b-instruct` y Whisper en `127.0.0.1:8178`. No usa las claves del entorno, proxies ni redirecciones HTTP. No inicia, descarga ni elimina modelos. Verifica el propietario de los servicios locales antes de enviar datos. Los puertos locales no autentican procesos del mismo equipo.

La instalación anterior tiene `opensky-voice.socket` configurado para loopback y `opensky-whisper.service` con Base multilingüe, CPU, cuatro hilos y español. Ambos estaban inactivos, sin escucha en 8178. El socket de desarrollo usa Unix y no es intercambiable con el TCP. Con la GPU libre, permiso para pruebas y sin otra sesión de Opensky, revisa las unidades con `systemctl --user cat opensky-voice.socket opensky-voice.service opensky-whisper.service`. Si corresponden a esta instalación y estaban inactivas, `systemctl --user start opensky-voice.socket` habilita temporalmente la activación por demanda. No uses `enable`. Si Ollama no está disponible, los comandos exactos siguen siendo utilizables.

### Reversión

1. Ejecuta `omarchy-shell opensky.local stop`. Retira solo las líneas añadidas para esta prueba, luego ejecuta `hyprctl reload` y `hyprctl configerrors` si editaste Hyprland.
2. Ejecuta `omarchy plugin disable opensky.local`. Para retirar también la copia, mueve únicamente esa carpeta a un destino nuevo fuera de plugins y ejecuta `omarchy-shell shell rescanPlugins`. La configuración de la barra puede conservar la entrada deshabilitada. Los temas y la aplicación estable quedan intactos.
3. Si activaste el socket exclusivamente para el ensayo y ninguna otra sesión lo usa, ejecuta `systemctl --user stop opensky-voice.socket opensky-voice.service opensky-whisper.service`. No detengas Ollama ni descargues su caché. Usa la instalación anterior o `npm start` para Electron.

## Arquitectura, privacidad y límites

El [adaptador](../bin/opensky-omarchy.js) reutiliza [createSession](../app/headless/cli.js), el validador, los comandos, el cliente de visión, la captura y el ejecutor. El [driver nativo](../app/headless/omarchy.js) comparte la selección por conector del fork. El proceso principal de Electron sigue en [main.js](../app/main.js), con ventanas, IPC, perfiles, captura, permisos y revisión propios. Rust y un segundo motor no tienen justificación sin una medición del cuello de botella.

**Protocolo privado.** Un objeto JSON por línea sobre stdin y stdout. La petición de texto lleva `type=text`, `text`, `output`, `workspace` y `address` de la ventana que tenía foco antes del panel. El identificador es efímero. No conserves la salida. La petición `{"type":"voice"}` admite después solo `{"type":"finish"}`. EOF, señales SIGINT/SIGTERM y mensajes adicionales cancelan. No existe mensaje de aprobación. El único método IPC específico de la barra es `opensky.local stop`.

| Evento | Significado |
| --- | --- |
| listening, processing, status | Grabador iniciado o trabajo en curso |
| action | Propuesta del motor, todavía sin garantía de ejecución |
| executing, mark | Inicio del lote o marca textual |
| transcript | Borrador editable, nunca enviado automáticamente |
| done, error | Fin de la petición o fallo |

El audio PCM mono de 16 kHz se mantiene en memoria hasta 30 segundos y se convierte a WAV para [transcribe](../app/local-services.js). Un timeout descarta la toma. Detener interrumpe el auxiliar propio y aborta la petición. El servidor puede seguir procesando una petición ya recibida. El plugin no controla procesos de otras aplicaciones.

**Revisión.** Se valida el lote completo. Se rechazan propuestas del modelo con más de un paso. Cada acción del modelo requiere el [diálogo GTK independiente](../bin/omarchy-review.py), incluso una tecla de navegación. Presenta el conector, la clase de ventana y el paso validado con caracteres ocultos escapados. La respuesta requiere un código aleatorio nuevo, nunca enviado a la barra ni al modelo. Se exige recorrer el texto y se rechazan respuestas prematuras o pasados 24 segundos. El diálogo solo recibe datos por tubería. No hay aprobación temporizada. Esto no autentica hardware frente a otro proceso malicioso con control de la sesión. No hay aislamiento por aplicación. Un atajo global puede afectar otra salida. Un cambio entre la última consulta y la entrega al compositor no es atómico.

**Tema.** En Omarchy 4.6.3, `Commons.Color` lee al inicio `~/.local/state/omarchy/current/theme/colors.toml` y `shell.toml`. El cambio de tema en vivo llega por IPC del shell. El panel y el icono heredan `Color.popups`, paleta de barra, acento, estado urgente, bordes y tipografía de `Style`. La paleta activa fue generada por Aether. No se escribe en `~/.config/aether/custom`, en el hook `theme-set.d` ni en los temas. Referencias oficiales de [Aether](https://github.com/omacom/aether/blob/main/docs/custom-apps.md), [temas de Omarchy](https://github.com/omacom/omarchy/blob/quattro/manual/43-making-your-own-theme.md) y [plugins](https://github.com/omacom/omarchy/blob/quattro/docs/omarchy-shell.md).

## Auditoría del 30 de diciembre de 2026

Base 55f7aff del fork, versión 0.9.9. La [incidencia #618](https://github.com/saadkamal/opensky/issues/618) propone el experimento para Electron. La base ya tiene esa ruta con RandR. La CLI sin adaptador reprodujo el rechazo de varias salidas. Quickshell estaba activo. Versiones instaladas de Omarchy 4.6.3, Hyprland 0.57.2, Quickshell 0.3.2.r7, grim 1.5.0, wtype 0.4, XWayland 24.1.15, PipeWire 1.6.12, WirePlumber 0.5.19, GTK 4.24.2, PyGObject 3.58.1 y Ollama 0.40.19. Existe el binario local wlrctl, identificado como 0.2.2 en el registro de instalación anterior.

| Salida | Modo y escala verificados | Origen lógico | Tamaño lógico | Último punto simulado |
| --- | --- | --- | --- | --- |
| eDP-2 | 1920×1200 al 160 % | 0, 0 | 1200×750 | 1199, 749 |
| HDMI-A-1 | 1920×1080 al 125 % | 1200, 0 | 1536×864 | 2735, 863 |

Dos lecturas de solo metadatos observaron foco en distintas salidas. No se cambió la disposición. Para rotaciones impares se intercambian ancho y alto antes de dividir por la escala y redondear. El motor usa una cuadrícula local de 0 a 1000. El ejecutor redondea cada componente por la dimensión lógica, limita al último punto interior y suma el origen. No usa píxeles XWayland. Rechaza escritura XWayland, destinos ambiguos, reflejados o sin foco y cambios observados de ventana, workspace o disposición. El clic y el scroll requieren puntero exacto dentro de la geometría de la ventana. Una ventana superpuesta puede tapar esa zona.

La captura de visión usa `grim -o` en JPEG. Para revisar el destino, grim 1.5.0 rechaza combinar `-o` y `-g`, comprobado en Sway virtual. Se lee únicamente el conector elegido con `-s 1 -t ppm`, se comprueba el tamaño y se extrae el rectángulo en memoria. La captura puede incluir cualquier ventana de esa pantalla. Si el tamaño lógico no coincide, se cancela.

### Modelos disponibles

Inventario local de 21 etiquetas por `/api/tags`, agrupadas por familia. `/api/show` confirmó completion, vision y tools para Qwen3-VL 4B sin indicadores de modelo remoto. Falta verificar el contrato con inferencia. No se dedujo visión de otros modelos por el nombre.

| Etiquetas o familia | Parámetros y cuantización |
| --- | --- |
| qwen3-vl:4b-instruct, qwen3-vl:2b-instruct | 4.0B y 1.7B, Q4_K_M, familias qwen3vl y clip |
| qwen3.5:2b, qwen3.5:4b-q4_K_M, qwen3.5:9b-q4_K_M | 1.9B Q8_0, 4.2B y 9B Q4_K_M |
| matriz-qwen35-{2b,4b,9b} con 16k, 32k y 64k, astra-qwen35-{2b,4b,9b} con 64k | 12 variantes de las tres bases anteriores |
| llama3.2:3b, qwen2.5-coder:7b | 3.2B y 7.6B Q4_K_M |
| nanbeige/Nanbeige4.3-3B:q4_k_m, Uni-Merge-Qwen3.5-0.8B-DomainMix-16in1-GGUF | 4.2B Q4_K_M y 773M IQ4_XS según el servidor |

El laboratorio del 21 de diciembre documentó 9/9 coordenadas para 4B en ejemplos sintéticos frente a 3/9 para 2B. No certificó el contrato completo, clic autónomo ni el ciclo de voz. Su primera respuesta de 8,535 s, mediana caliente de 1,503 s y 4491 MiB de VRAM **total** corresponden al ensayo anterior de API. Los 152,3 MiB de la barra anterior eran del cgroup. No son una comparación de estas interfaces.

## Validación y medición pendiente

`node --test test/omarchy.test.js test/omarchy-widget.test.js` cubre los controles del adaptador y el traspaso de foco del widget, incluida la cancelación durante el cierre o el arranque de Node. `npm run check` incluye la batería offline. `xvfb-run -a npm run smoke -- --disable-gpu` verifica Electron con medios simulados. Se instanció el widget en Sway virtual con pixman y Qt por software, y se renderizó su contenido en dos paletas. Quedan pendientes el cambio de tema de Aether en vivo y la prueba de Electron de la incidencia #618.

En Hermes, `open files` abrió una ventana de Folio por envío mediante el adaptador directo, el atajo global y el icono en HDMI-A-1 (workspace 11) y eDP-2 (workspace 2). El atajo de parada durante el cierre impidió el arranque de Node en ambas salidas. Las pruebas usaron ventanas vacías y se limitaron a la orden local.

| Métrica | Electron upstream | Quickshell + Node |
| --- | --- | --- |
| RSS y PSS del árbol en reposo y pico | Pendiente | Pendiente |
| CPU en reposo y uso | Pendiente | Pendiente |
| Inicio hasta poder escribir | Pendiente | Pendiente |
| Primera respuesta fría y caliente | Pendiente | Pendiente |
| Latencia de acción y Stop | Pendiente | Pendiente |
| VRAM del modelo por separado | Pendiente | Pendiente |

**Hipótesis.** Compartir el shell y no mantener Node en reposo podría reducir la memoria. Arrancar Node por petición y consultar varias veces Hyprland puede aumentar la latencia.

**Solo cuando esté libre la GPU y con autorización de laboratorio.**

1. Usa una sesión limpia con ventanas Wayland vacías, sin cuentas, credenciales ni datos personales. Prueba primero Stop en cada salida. Verifica foco, workspace, cambio de foco durante la espera, desconexión y reconexión, cancelación de voz y ausencia de auxiliares propios al cerrar. No cambies escalado ni disposición automáticamente.
2. Establece primero la línea base de Electron upstream en un escenario compatible. Con dos salidas, registra el rechazo como tal. Mide aparte el fork Electron optativo. Usa la misma resolución, tema, ventana, idioma, modelo Qwen3-VL 4B y política de revisión. No compares un rechazo con una tarea completada.
3. Alterna cinco repeticiones por edición. Mide 60 s de reposo y luego la misma secuencia de abrir la barra, escribir texto sintético, desplazar, preguntar por una figura de prueba y cancelar. Mide voz por separado con la misma frase y Whisper CPU. Comprueba cada efecto en la ventana. Para clic, calibra con un blanco inocuo tras confirmar la geometría. No guardes audio, contenido de pantalla ni transcripciones.
4. Muestrea cada 250 ms los descendientes por PPid. Suma RSS y PSS de `/proc/<pid>/smaps_rollup` y calcula CPU con las diferencias de utime y stime de `stat` divididas por CLK_TCK y tiempo real. Registra pérdidas de procesos breves. Mide la barra con y sin plugin e informa ambos totales y la diferencia. Separa Ollama, runner y Whisper. Atribuye VRAM por proceso con `nvidia-smi` y contrasta con `/api/ps`. No fuerces desalojos.
5. Con reloj monotónico, mide invocación a campo listo, Intro a primera respuesta visible, aprobación a efecto y Stop a último auxiliar cerrado. Separa el tiempo humano, las corridas frías y calientes, las medianas y los rangos. No declares ahorro sin estas mediciones.
