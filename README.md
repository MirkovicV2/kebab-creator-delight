# DejaVu Kebab · Pedidos a domicilio

Versión local de la web del restaurante con Next.js App Router, D1 y Stripe Checkout en modo prueba. El cliente elige platos y extras sin registrarse. El local recibe en su panel los pedidos cuyo pago ha confirmado Stripe.

## Puesta en marcha

Abre en IntelliJ el directorio de trabajo de la rama `feat/nextjs-pedidos-stripe-test`. Usa Node **22.24.0** (también indicado en `.nvmrc`) y npm. Si PowerShell muestra otra versión con `node -v`, puedes seleccionar la instalación que se preparó en este PC para la terminal actual.

```powershell
$env:Path = "$env:LOCALAPPDATA\deja-vu-node22\node_modules\node\bin;$env:LOCALAPPDATA\deja-vu-node22\node_modules\.bin;$env:Path"
node -v
```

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

En este PC está instalada la CLI de Stripe 1.56.2. Añádela a la terminal de PowerShell que usará el listener. En otros equipos puedes instalarla siguiendo la [guía de Stripe](https://docs.stripe.com/stripe-cli).

```powershell
$env:Path = "$env:LOCALAPPDATA\deja-vu-stripe-cli\v1.56.2;$env:Path"
stripe --version
```

1. Activa un sandbox en Stripe. Copia `.dev.vars.example` a `.dev.vars` (`Copy-Item .dev.vars.example .dev.vars` en PowerShell). Define `STRIPE_SECRET_KEY` con la clave secreta `sk_test_…` de ese sandbox. `APP_ORIGIN` debe coincidir con la dirección que abres en el navegador, incluido el puerto.
2. En otra terminal inicia sesión con la CLI de Stripe y reenvía los eventos de ese mismo sandbox.

   ```sh
   stripe login
   stripe listen --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.expired,charge.refunded,refund.created,refund.updated --forward-to http://localhost:3000/api/stripe/webhook
   ```

3. Guarda el secreto `whsec_…` que imprime `stripe listen` como `STRIPE_WEBHOOK_SECRET` en `.dev.vars`. Reinicia Next. Deja el listener abierto durante el pago.
4. Abre `/gestion`, inicia sesión y pulsa **Activar avisos sonoros**. En otra ventana, abre `/pedido-online` durante el horario de reparto. Para probar un total concreto, elige dos kebabs de pollo con un extra de pan cada uno. Productos **15,40 €**, reparto **2,50 €**, total **17,90 €**. Usa la zona **Rivas Centro**, la calle **Calle de Prueba Rivas Centro**, número **1**, CP **28523** y datos de cliente ficticios.
5. Pulsa **Pagar** y completa el Checkout alojado con la tarjeta de prueba **4242 4242 4242 4242**, una fecha futura y un CVC de tres cifras. La página de retorno muestra **Confirmando pago** hasta que llegue el webhook. Una vez confirmado aparecen el número de pedido y la indicación **Pendiente de aceptación**. Si cancela en Stripe, el cliente puede volver al carrito y retomar el mismo intento. El estado de la sesión expirada se recibe también por webhook.

Una sesión creada desde un evento genérico de la CLI carece de la referencia del pedido. Para verificar la comanda de extremo a extremo, inicia el pago en la propia web. Las credenciales y los archivos de D1 están excluidos de Git. [CLI de Stripe](https://docs.stripe.com/stripe-cli/use-cli) · [Tarjetas de prueba](https://docs.stripe.com/testing) · [Confirmación de pagos](https://docs.stripe.com/checkout/fulfillment).

## Uso en el local

Para probar `/gestion` en una tablet Android física por USB, activa la depuración USB, autoriza el PC y, con Android Platform Tools, ejecuta `adb reverse tcp:3000 tcp:3000`. Abre `http://localhost:3000/gestion` en Chrome de la tablet. Así la web y la D1 siguen en tu ordenador. [Acceso al servidor local desde Android](https://developer.android.com/develop/ui/views/layout/webapps/access-local-server).

El panel consulta el servidor cada tres segundos. Una comanda pagada queda destacada hasta su aceptación. El navegador recuerda los números que ya han sonado en esa tablet. Tras recargar, el navegador puede requerir que se vuelva a activar el audio. El personal puede aceptar, iniciar la preparación, marcar en reparto y entregar. D1 registra el usuario y la hora de cada transición. El historial muestra los últimos 30 pedidos finalizados.

**Pausar pedidos** cierra las nuevas solicitudes. En **Disponibilidad** puedes buscar un plato, marcarlo agotado y volver a ofrecerlo. El servidor aplica estos controles en el checkout. Las sesiones ya emitidas pueden completarse hasta su vencimiento y el local recibe también esos pagos.

**Cancelaciones y devoluciones.** Cancela la comanda desde el panel y confirma la acción. El pedido seguirá marcado como pagado y pendiente de devolución. Abre el pago correspondiente en el Dashboard de Stripe **Test**, comprueba el importe y solicita la devolución total. Mantén activo el listener. La aplicación distingue el estado de la cocina del reembolso y espera la confirmación de Stripe para indicar «Reembolsado». Los historiales de comanda y del pago permiten revisar ambas acciones. [Devoluciones en Stripe](https://docs.stripe.com/refunds).

## Catálogo y condiciones de reparto

Las migraciones están en `migrations/`. `scripts/catalog-seed.mjs` importa los JSON iniciales de la carta y el restaurante. Conserva los 96 productos en sus nueve categorías, el orden, fotos, precios, extras, alérgenos, horarios y barrios. Inicio, carta y checkout leen D1 en cada petición. La ruta `/carta?producto=turkish-specialties-kebab` abre el producto en su categoría, `/carta.pdf` dirige a la carta y `/nosotros` a contacto. También se conservan los antiguos enlaces de GitHub Pages con formato `/?/carta&producto=...`.

Los precios, suplementos, importes de línea y portes se calculan y guardan en céntimos de euro. El servidor comprueba las opciones que admite cada producto, el mínimo, la disponibilidad y el horario de **Europe/Madrid**. Valida la calle, el número, el CP y el barrio declarados. En la misma transacción guarda una copia de los nombres, extras, cantidades, precios y dirección. Un cambio posterior en la carta no modifica la comanda. El intento del carrito y la sesión Stripe tienen claves de idempotencia. La vuelta del navegador solo consulta un estado público mínimo mediante una referencia aleatoria. El webhook verifica el cuerpo original y contrasta el importe, la divisa, la referencia y el estado con la sesión consultada en Stripe.

**Datos por confirmar con el dueño.** El catálogo trae los nombres Rivas Centro, Covibar, La Luna y Pablo Iglesias, pero no su callejero de reparto. Cada zona tiene una única vía ficticia `Calle de Prueba <barrio>` con CP 28523. El mínimo provisional es **12,00 €** antes de portes y la tarifa es **2,50 €** en las cuatro zonas. El horario provisional de reparto coincide con el de apertura del local y el lunes está cerrado. Antes de aceptar pedidos reales hay que acordar la cobertura por calle, números y CP, portes y mínimos por zona, horario de cocina y última admisión, festivos y procedimiento de devolución.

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

Para Playwright instala Chromium la primera vez con `npx playwright install chromium`. Las pruebas crean sus propias D1 temporales. Las de navegador arrancan Next en el puerto **4175** y un doble del proveedor de pagos en **4186**, ambos en loopback. Ejercitan el cliente, un webhook firmado, el acceso del personal y la gestión desde la tablet. Las pruebas de integración cierran y abren D1 para comprobar la persistencia. El pago alojado en el sandbox de Stripe se verifica con la CLI y las credenciales de la sección anterior.

La rama es local. El workflow de GitHub Pages pertenece a la versión estática publicada desde `main`. La aplicación dinámica requiere el runtime de Workers para un eventual despliegue. Esta fase se ejecuta en localhost y utiliza una base local.

## Verificación de esta entrega

Con Node 22.24.0 pasaron 39 pruebas de Vitest y siete de Playwright, además de ESLint y la comprobación de TypeScript. El recorrido de navegador comprobó un pedido de 17,90 €, la vuelta anterior al webhook, la entrega de dos notificaciones firmadas para la misma sesión, un solo aviso sonoro después de recargar y los cuatro pasos de la comanda. Un nuevo proceso de Next recuperó el mismo pedido pagado y entregado desde D1. Next compiló en Windows y en WSL. OpenNext generó el Worker en WSL. El Worker sirvió la carta y permitió iniciar y cerrar sesión en el panel.

La comprobación automatizada empleó un proveedor de pago local de ensayo. El recorrido con la página alojada en el sandbox de Stripe queda pendiente de configurar las credenciales de ese sandbox y el secreto del listener.
