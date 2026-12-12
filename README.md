# DejaVu Kebab · Pedidos a domicilio

Versión local de la web del restaurante con Next.js App Router, D1 y Stripe Checkout en modo prueba. El cliente elige platos y extras sin registrarse. El local recibe en su panel los pedidos cuyo pago ha confirmado Stripe.

## Demo en el portátil

En un portátil con Git, Node **22.24.0** y npm, ejecuta estos comandos una vez desde la carpeta donde quieras descargar el proyecto.

```sh
git clone --branch demo/pedidos-portatil --single-branch https://github.com/MirkovicV2/kebab-creator-delight.git dejavu-demo
cd dejavu-demo
npm ci
npm run demo:local
```

Deja la terminal abierta. El primer arranque prepara la carta, la base de datos y el usuario `tablet` en ese portátil. Abre el [panel del local](http://127.0.0.1:4195/gestion), lee la contraseña en `.local/ensayo/tablet.txt` y activa los avisos sonoros. En otra pestaña abre el [pedido de ejemplo](http://127.0.0.1:4195/pedido-online?producto=turkish-specialties-kebab). El apartado [Hacer un pedido de ensayo](#hacer-un-pedido-de-ensayo-sin-cuenta-de-stripe) incluye la dirección de reparto y los pasos hasta la entrega. Para repetir la demo mañana basta con ejecutar `npm run demo:local` desde esa carpeta.

El botón **Confirmar pago de ensayo** simula el cobro en el portátil. Para mostrar el formulario oficial de tarjeta dentro de la web y ver la transacción en tu sandbox de Stripe, prepara el entorno del puerto 3000 con los dos apartados [Puesta en marcha](#puesta-en-marcha) y [Probar el cobro con Stripe](#probar-el-cobro-con-stripe).

## Puesta en marcha

Instala las dependencias, prepara D1 y arranca Next desde el directorio del proyecto.

```sh
npm ci
npm run db:migrate
npm run db:seed
npm run staff:create -- tablet
npm run dev
```

La web queda en [localhost:3000](http://localhost:3000), con [carta](http://localhost:3000/carta), [pedidos](http://localhost:3000/pedido-online) y [panel del local](http://localhost:3000/gestion). En la primera alta, el comando guarda el usuario y la contraseña aleatoria en `.local/tablet.txt`, excluido de Git. Abre ese archivo localmente para iniciar sesión. Para crear otro usuario puedes definir `STAFF_PASSWORD` en la terminal y ejecutar `npm run staff:create -- otro-usuario` con una contraseña de 14 a 128 caracteres. Volver a ejecutar el comando para un usuario existente conserva su acceso. Las sesiones del personal caducan a las 12 horas y «Cerrar sesión» las revoca en D1.

Las migraciones y la carga inicial usan D1 **local**. Los datos se guardan en `.wrangler/state/v3/d1` dentro del proyecto. Puedes detener y volver a arrancar el servidor con `npm run dev`. Conserva esa carpeta para recuperar pedidos, disponibilidad, usuarios y cambios de estado. Ejecutar de nuevo `db:seed` añade documentos iniciales que falten y respeta los registros existentes.

## Hacer un pedido de ensayo sin cuenta de Stripe

Ejecuta `npm run demo:local` desde la carpeta del proyecto. Deja esa terminal abierta. El ensayo funciona a cualquier hora y el pago se confirma en el propio PC. Usa datos de cliente ficticios.

1. Abre el [panel de ensayo](http://127.0.0.1:4195/gestion). Entra como `tablet` con la contraseña de `.local/ensayo/tablet.txt` y pulsa **Activar avisos sonoros**.
2. En otra pestaña abre el [kebab del pedido de ensayo](http://127.0.0.1:4195/pedido-online?producto=turkish-specialties-kebab). Elige pollo, marca **Extra de pan**, pon **2** unidades y añádelas al carrito. Con reparto, el total es **17,90 €**.
3. Usa el barrio **Rivas Centro**, **Calle de Prueba Rivas Centro**, número **1**, CP **28523** y un teléfono de ejemplo como **600000001**. Pulsa **Pagar** y, en la pantalla local, **Confirmar pago de ensayo**. También puedes cancelar para volver al carrito y retomar el intento.
4. Comprueba el número de pedido en ambas pestañas. En el panel pulsa **Aceptar**, **En preparación**, **En reparto** y **Entregado**. El pedido finalizado pasa a **Historial**.

En cada comanda, **Ver pago de ensayo local** abre el comprobante con el número y el importe. Estos ensayos se guardan exclusivamente en la D1 de tu PC, incluso si después te registras en Stripe.

Para parar pulsa `Ctrl+C`. Al repetir `npm run demo:local` se conservan los pedidos en la D1 de `.local/ensayo/`. Esa carpeta también contiene el acceso del personal y queda excluida de Git. La aplicación normal del puerto 3000 utiliza su propia base. El ensayo usa los puertos locales 4195, 4175 y 4186. Detén el ensayo antes de ejecutar Playwright, que reutiliza los dos últimos.

## Probar el cobro con Stripe

En este PC está instalada la CLI de Stripe 1.56.2. En otros equipos instala la CLI y deja el ejecutable `stripe` en el PATH. [Instalación de la CLI](https://docs.stripe.com/stripe-cli).

1. Selecciona tu sandbox existente en el selector de cuentas del Dashboard. En **Claves de API** copia la clave secreta (`sk_test_…`) y la publicable (`pk_test_…`) del mismo sandbox. Si aún no tienes `.dev.vars`, crea una copia de `.dev.vars.example` con ese nombre. Guárdalas en `STRIPE_SECRET_KEY` y `STRIPE_PUBLISHABLE_KEY`, respectivamente, en el archivo privado del PC. Deja `APP_ORIGIN=http://localhost:3000`. Stripe.js recibe únicamente la clave publicable y el secreto de la sesión de ese pedido. [Claves de API de Stripe](https://docs.stripe.com/keys).
2. Desde la carpeta del proyecto ejecuta `npm run stripe:listen` y deja la terminal abierta. Este comando utiliza la misma clave para suscribirse a los eventos de ese sandbox y guarda el secreto de firma del webhook en `.dev.vars`. La terminal indica cuándo está conectado.

3. En otra terminal arranca Next con `npm run dev` o reinícialo si estaba abierto. Usa [pedidos con Stripe en el puerto 3000](http://localhost:3000/pedido-online). Los pedidos creados en el simulador del puerto 4195 tienen comprobantes locales.
4. Abre `/gestion`, inicia sesión y pulsa **Activar avisos sonoros**. En otra ventana, abre `/pedido-online` durante el horario de reparto. Para probar un total concreto, elige dos kebabs de pollo con un extra de pan cada uno. Productos **15,40 €**, reparto **2,50 €**, total **17,90 €**. Usa la zona **Rivas Centro**, la calle **Calle de Prueba Rivas Centro**, número **1**, CP **28523** y datos de cliente ficticios.
5. Pulsa **Pagar**. El resumen y el formulario oficial de Stripe se abren dentro de `/pedido-online`. Introduce la tarjeta de prueba **4242 4242 4242 4242**, una fecha futura y un CVC de tres cifras. La página de retorno muestra **Confirmando pago** hasta que llegue el webhook. Una vez confirmado aparecen el número de pedido y la indicación **Pendiente de aceptación**. El cliente puede pulsar **Volver al carrito** y retomar el mismo intento si conserva sus productos y datos. El estado de la sesión expirada se recibe también por webhook.

Una sesión creada desde un evento genérico de la CLI carece de la referencia del pedido. Para verificar la comanda de extremo a extremo, inicia el pago en la propia web. Las credenciales y los archivos de D1 están excluidos de Git. [CLI de Stripe](https://docs.stripe.com/stripe-cli/use-cli) · [Tarjetas de prueba](https://docs.stripe.com/testing) · [Confirmación de pagos](https://docs.stripe.com/checkout/fulfillment).

## Seguimiento para el cliente

Después del pago, el cliente ve el número de pedido y la fase que ha marcado el local. El recorrido pasa por **Pendiente de aceptación**, **Aceptado**, **En preparación**, **En reparto** y **Entregado**. Los cambios hechos en la tablet aparecen automáticamente en la página abierta. Si el local cancela un pedido, el seguimiento distingue la cancelación de la devolución confirmada.

Desde **Mis pedidos** (`/mis-pedidos`) se puede volver al seguimiento tras cerrar la pestaña, sin registrarse. El navegador recuerda los diez últimos enlaces de seguimiento que se han guardado en ese dispositivo. Quien tenga el enlace privado puede consultar el estado. La vista pública muestra el número, el pago y la fase del pedido, y mantiene los datos de contacto y reparto en el panel del local.

Los enlaces antiguos de `/pedido/resultado/[ref]` siguen funcionando. Al abrir uno se añade a **Mis pedidos** en ese navegador. Si se borran los datos del navegador, se puede recuperar el seguimiento con una copia del enlace. En esta versión local, el enlace se abre desde un navegador con acceso a la misma instancia de la web.

## Correo con el enlace de seguimiento

El cliente introduce su correo en los datos de reparto. Stripe recibe la misma dirección para rellenar el Checkout. Cuando el webhook verifica el pago, D1 guarda la comanda y pone en cola un correo con el número del pedido y el botón **Seguir mi pedido**. El enlace funciona sin iniciar sesión, incluso en un navegador que aún no tiene ese pedido en **Mis pedidos**.

**Prueba local.** Con `ORDER_EMAIL_MODE=preview` (valor predeterminado), el mensaje se guarda en la bandeja privada del restaurante. Haz un pedido nuevo, confirma el pago y entra en **Gestión → Correos de seguimiento** (`/gestion/correos`). Abre el mensaje para comprobar el destinatario y seguir el enlace. El simulador del puerto 4195 genera enlaces de ese mismo simulador. Los pedidos pagados antes de instalar esta función conservan su enlace original.

**Entrega en buzones reales.** La aplicación incluye el transporte de Resend. En el entorno del servidor configura `ORDER_EMAIL_MODE=resend`, `RESEND_API_KEY`, `ORDER_EMAIL_FROM` (dirección de un dominio verificado) y `ORDER_TRACKING_ORIGIN` (origen HTTPS público que sirva esta misma aplicación y sus pedidos). La plantilla y las variables de ejemplo están en `.dev.vars.example`. Mantén las credenciales en variables privadas. [Dominios de envío en Resend](https://resend.com/docs/dashboard/domains/introduction).

Un reenvío del webhook reutiliza la notificación del pedido. Si falla la entrega del correo, el personal sigue recibiendo la comanda pagada. Los reintentos conservan el contenido y la clave de idempotencia originales. El panel permite reintentar mensajes pendientes una vez transcurrido su plazo de espera. Si el envío quedó sin respuesta y se acerca al límite de idempotencia del proveedor, queda para revisión. La aceptación del mensaje por el proveedor se registra por separado de la entrega en el buzón. [Idempotencia de Resend](https://resend.com/docs/dashboard/emails/idempotency-keys).

## Uso en el local

Para probar `/gestion` en una tablet Android física por USB, activa la depuración USB, autoriza el PC y, con Android Platform Tools, ejecuta `adb reverse tcp:3000 tcp:3000`. Abre `http://localhost:3000/gestion` en Chrome de la tablet. Así la web y la D1 siguen en tu ordenador. [Acceso al servidor local desde Android](https://developer.android.com/develop/ui/views/layout/webapps/access-local-server).

Al abrir `/gestion`, pulsa **Activar avisos sonoros**. La cabecera indica si la tablet está conectada y cuándo recibió la última respuesta. Actualiza las comandas cada tres segundos. Mientras falla la conexión, conserva la última vista y bloquea los cambios hasta volver a sincronizar.

**Nuevos**, **En cocina** y **En reparto** muestran primero los pedidos más antiguos. Cada comanda indica los minutos de espera y sus extras. Al aceptar, selecciona **30, 45 o 60 minutos**. El cliente verá la hora de entrega estimada en su enlace de seguimiento. Los siguientes toques registran la preparación, la salida a reparto y la entrega. D1 guarda quién hizo el cambio y cuándo. El historial conserva a la vista los últimos 30 pedidos finalizados.

Si un pedido pagado lleva tres minutos sin aceptar, la tablet lo señala y emite un recordatorio si tiene el sonido activado. El navegador recuerda los avisos después de recargar. Si el dispositivo suspende el audio, vuelve a pulsar el control de sonido.

**Pausar pedidos** cierra las nuevas solicitudes. En **Disponibilidad** puedes buscar un plato, marcarlo agotado y volver a ofrecerlo. El servidor aplica estos controles en el checkout. Las sesiones ya emitidas pueden completarse hasta su vencimiento y el local recibe también esos pagos.

**Cancelaciones y devoluciones.** Cancela la comanda desde el panel y confirma la acción. El pedido seguirá marcado como pagado y pendiente de devolución. Abre el pago correspondiente en el Dashboard de Stripe **Test**, comprueba el importe y solicita la devolución total. Mantén activo el listener. La aplicación distingue el estado de la cocina del reembolso y espera la confirmación de Stripe para indicar «Reembolsado». Los historiales de comanda y del pago permiten revisar ambas acciones. [Devoluciones en Stripe](https://docs.stripe.com/refunds).

## Catálogo y condiciones de reparto

Las migraciones están en `migrations/`. `scripts/catalog-seed.mjs` importa los JSON iniciales de la carta y el restaurante. Conserva los 96 productos en sus nueve categorías, el orden, fotos, precios, extras, alérgenos, horarios y barrios. Inicio, carta y checkout leen D1 en cada petición. La ruta `/carta?producto=turkish-specialties-kebab` abre el producto en su categoría, `/carta.pdf` dirige a la carta y `/nosotros` a contacto. También se conservan los antiguos enlaces de GitHub Pages con formato `/?/carta&producto=...`.

Los precios, suplementos, importes de línea y portes se calculan y guardan en céntimos de euro. El servidor comprueba las opciones que admite cada producto, el mínimo, la disponibilidad y el horario de **Europe/Madrid**. Valida la calle, el número, el CP y el barrio declarados. En la misma transacción guarda una copia de los nombres, extras, cantidades, precios y dirección. Un cambio posterior en la carta no modifica la comanda. El intento del carrito y la sesión Stripe tienen claves de idempotencia. La vuelta del navegador solo consulta un estado público mínimo mediante una referencia aleatoria. El webhook verifica el cuerpo original y contrasta el importe, la divisa, la referencia y el estado con la sesión consultada en Stripe.

**Datos por confirmar con el dueño.** El catálogo trae los nombres Rivas Centro, Covibar, La Luna y Pablo Iglesias, pero no su callejero de reparto. Cada zona tiene una única vía ficticia `Calle de Prueba <barrio>` con CP 28523. El mínimo provisional es **12,00 €** antes de portes y la tarifa es **2,50 €** en las cuatro zonas. El horario provisional de reparto coincide con el de apertura del local y el lunes está cerrado. Antes de aceptar pedidos reales hay que acordar la cobertura por calle, números y CP, portes y mínimos por zona, horario de cocina y última admisión, festivos y procedimiento de devolución.

### Configurar las condiciones de reparto

En **Gestión → Reparto** (`/gestion/reparto`), el personal puede editar zonas, códigos postales, calles, mínimos y portes, y los tramos semanales en hora de Madrid. La última admisión es el primer minuto en que el tramo deja de aceptar pedidos. Para un turno que atraviesa medianoche, define un tramo en cada día. Guarda las reglas provisionales para probarlas. Cuando el titular valide los datos, marca la casilla de confirmación y guarda. La configuración confirmada se conserva al reiniciar o volver a importar el catálogo. La cocina puede seguir pausando las nuevas admisiones desde comandas.

### Supervisar el servicio y los cobros

Si aparece un aviso de sesión inaccesible, verifica que las claves pertenezcan al sandbox en el que se creó el pedido. Si el cobro existe pero la comanda perdió su identificador de sesión, pide a soporte que compruebe en Stripe Test el identificador de pedido, la referencia, la divisa y el total, y recupere la asociación antes de reenviar el webhook. Mantén la incidencia abierta hasta que el panel muestre la comanda.

`npm run dev` y `npm run demo:local` arrancan una comprobación cada minuto aunque la tablet esté cerrada. En un proceso de Next iniciado por otro medio, ejecuta `npm run ops:watch` en la misma carpeta y con la misma configuración D1. Para hacer una sola pasada usa `npm run ops:watch -- --once`. El PC y el proceso deben estar encendidos. El Worker incorpora el mismo trabajo en un Cron Trigger de un minuto. Para probar su ejecución en la preview local usa `npm run preview -- --test-scheduled` y abre `/cdn-cgi/local/scheduled?format=json`. [Cron Triggers de Cloudflare](https://developers.cloudflare.com/workers/configuration/cron-triggers/).

En `/gestion/incidencias` aparecen las comandas pagadas sin aceptar durante tres minutos, los cobros confirmados en Stripe Test que siguen pendientes en D1 y las cancelaciones pagadas que llevan quince minutos esperando la devolución total. El monitor consulta Stripe por lotes, conserva los avances en D1 y muestra el estado de la última ejecución. Ante un cobro pendiente, comprueba el importe y el pedido en Stripe Test, reenvía el evento y verifica que llegue a cocina. El webhook firmado confirma pagos y devoluciones. El monitor tiene acceso de lectura a Stripe.

El aviso de respaldo se guarda en D1 con `OPS_ALERT_MODE=preview` por defecto. El panel indica cuándo se ha capturado. Para que el responsable lo reciba en su buzón, configura `OPS_ALERT_MODE=resend`, `OPS_ALERT_EMAIL`, un `ORDER_EMAIL_FROM` verificado, `RESEND_API_KEY` y un `ORDER_TRACKING_ORIGIN` HTTPS accesible. El correo contiene el número, el motivo y el enlace al panel privado. Cada incidencia tiene una clave de envío estable. Los errores transitorios se reintentan y los envíos ambiguos antiguos quedan para revisión. El correo de seguimiento del cliente se configura por separado.

## Compilación y pruebas

```sh
npm run lint
npm run typecheck
npm test
npm run test:e2e
npm run build
npm run build:worker
npm run preview
```

La preview usa Wrangler y D1 local en [localhost:8787](http://localhost:8787). Si ese puerto está ocupado, usa `npm run preview -- --port 8793` y ajusta `APP_ORIGIN` y el destino del listener. Con OpenNext en Windows puedes ejecutar el build y la preview en WSL. Copia los archivos de esta rama a una carpeta del sistema de archivos de Ubuntu, instala allí con `npm ci` y repite `db:migrate`, `db:seed` y `staff:create`. Esa copia tiene su propia D1. No copies `node_modules` entre Windows y Linux. [Configuración de OpenNext para Workers](https://opennext.js.org/cloudflare/get-started).

Para Playwright instala Chromium la primera vez con `npx playwright install chromium`. Las pruebas crean sus propias D1 temporales. Las de navegador arrancan Next en el puerto **4175** y un doble del proveedor de pagos en **4186**, ambos en loopback. Ejercitan el cliente, un webhook firmado, el acceso del personal y la gestión desde la tablet. Las pruebas de integración cierran y abren D1 para comprobar la persistencia. El formulario incrustado se prueba con las claves del sandbox y el listener de la sección anterior.

La demo se ejecuta en localhost y utiliza la base de datos de cada portátil. El workflow de GitHub Pages publica la versión estática desde `main`. La aplicación dinámica requiere el runtime de Workers para un eventual despliegue.

## Verificación de esta entrega

Las pruebas de cocina cubren el orden de entrada, los extras, la estimación que recibe el cliente, el recordatorio tras recargar y la desconexión justo después de aceptar. Las de reparto verifican límites horarios, cambios de tarifa desde la tablet, ediciones concurrentes y conservación de la comanda original. En la supervisión se probaron reintentos, calendarios de revisión, sesiones inaccesibles y registros antiguos sin fecha fiable.

Para comprobar la conciliación con Stripe Test, se reprodujo en una D1 aislada una comanda pendiente asociada a una sesión ya pagada del sandbox. Dos ejecuciones generaron una sola incidencia y un solo aviso de prueba. Se verificó también la ejecución de la tarea programada en el Worker local.

Con Node 22.24.0 pasaron las pruebas de Vitest y Playwright en escritorio y móvil, además de ESLint y la comprobación de TypeScript. El recorrido de navegador comprobó un pedido de 17,90 €, la vuelta anterior al webhook, la entrega de dos notificaciones firmadas para la misma sesión, un solo aviso sonoro después de recargar y los cuatro pasos de la comanda. Un nuevo proceso de Next recuperó el mismo pedido pagado y entregado desde D1. Next compiló en Windows y en WSL. OpenNext generó el Worker en WSL. El Worker sirvió la carta y permitió iniciar y cerrar sesión en el panel.

Las pruebas automatizadas emplean un proveedor de pago de ensayo. Las sesiones alojadas iniciadas en versiones anteriores pueden completar su proceso original. Con ambas claves de prueba, los pedidos nuevos muestran el formulario dentro de la web. Si solo se ha configurado la clave secreta, el botón **Pagar** abre el Checkout alojado oficial del mismo sandbox en esa pestaña.

En la comprobación con el sandbox de Stripe, **Pedir este plato → Pagar** creó una sesión de 17,90 € y mostró el formulario de tarjeta en español dentro de `/pedido-online` a 435 px de ancho. Stripe confirmó el importe en EUR, el modo de prueba y el estado pendiente de pago. La prueba se detuvo antes de enviar la tarjeta.
