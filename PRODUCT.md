# Product

## Register

product

## Users

Dos audiencias sobre la misma PWA mobile-first:

1. **Clientes walk-in (audiencia principal).** Compradores parados dentro de una
   tienda física (ej. La Isla Surfshop) que escanean un QR o reciben un link
   `/<slug>` y consultan, sin crear cuenta ni loguearse, si un producto está en
   su talle en esa sucursal o en otra. Contexto: de pie, apurados, una sola
   mano, luz de tienda variable, red de celular. Tarea: "¿está mi talle acá?".
2. **Vendedores y encargados (staff, autenticados).** Empleados que escanean
   códigos de barras con la cámara durante la atención al cliente y necesitan
   la matriz completa de stock por sucursal y talle. Admins ven además un
   dashboard de analytics.

## Product Purpose

Findy es un SaaS multi-tenant de consulta de stock en tienda. Conecta el ERP /
e-commerce de cada marca (Quanam, Supabase, Fenicio...) y expone una sola
interfaz rápida para responder "¿dónde hay stock de este artículo en este
talle?". Éxito = la respuesta llega en segundos, en el celular, sin fricción:
el cliente walk-in no abandona la compra y el vendedor no camina al depósito.

## Brand Personality

Calma, precisa, confiable. La base es sobria y monocroma (el color queda
reservado para los estados de stock: verde = hay, naranja = en otra sucursal,
azul = tu local, rojo = error). El **modo público para clientes admite un tono
más cálido y comercial** que la vista de staff: más producto (foto, nombre,
precio), menos matriz de datos; amigable sin volverse una tienda online.

## Anti-references

- **App de juguete.** Nada que parezca demo, prototipo o proyecto de fin de
  semana: spacing descuidado, estados sin diseñar, copy improvisado. Se usa en
  el piso de venta frente al cliente; tiene que verse confiable.
- **E-commerce recargado.** Sin banners, carruseles, badges de oferta
  agresivos ni ruido promocional. El modo público muestra UN producto y su
  disponibilidad; no es una home de tienda online.

## Design Principles

1. **La respuesta primero.** Cada pantalla existe para responder "¿hay stock?".
   La disponibilidad por talle es la jerarquía máxima; todo lo demás (precio,
   foto, tabla completa) la acompaña, nunca la tapa.
2. **El color es semántica de stock.** Verde/naranja/azul/rojo significan
   siempre lo mismo en toda la app. Ningún elemento decorativo compite con ese
   código.
3. **Una mano, de pie, con apuro.** Targets táctiles generosos, acciones
   primarias al alcance del pulgar, cero pasos que no aporten a la consulta.
4. **El tenant es la marca visible.** Logo y branding del cliente (La Isla,
   etc.) al frente; Findy es la infraestructura silenciosa detrás.
5. **Dos registros, una familia.** La vista de staff es densa y operativa; la
   pública es cálida y orientada a producto. Comparten tokens, tipografía y
   semántica de color para sentirse el mismo sistema.

## Accessibility & Inclusion

- WCAG 2.1 AA: contraste de texto ≥4.5:1 (≥3:1 para texto grande), foco
  visible, roles/aria en controles interactivos.
- Targets táctiles ≥44px: uso real es de pie, en movimiento, con una mano.
- `prefers-reduced-motion` respetado en toda animación.
- La disponibilidad de talles nunca se comunica solo por color (verde/naranja):
  siempre acompañada de texto, título o marca (✓ / tachado), por daltonismo.
- Idioma: español rioplatense (voseo), consistente en UI y mensajes de error.
