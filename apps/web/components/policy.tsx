"use client";

import { Brand, LanguageMenu, useLanguage } from "./common";

const support = "ramsescangles@gmail.com";

export function Policy({ page }: { page: "privacy" | "terms" }) {
  const [language, setLanguage] = useLanguage("en");
  const es = language === "es";
  const privacy = es ? "Política de privacidad" : "Privacy policy";
  const terms = es ? "Términos de servicio" : "Terms of service";
  return (
    <>
      <header className="site-header">
        <Brand />
        <LanguageMenu language={language} onChange={setLanguage} />
      </header>
      <main className="policy">
        <h1>{page === "privacy" ? privacy : terms}</h1>
        <time dateTime="2026-12-20">
          {es ? "Desde el 20 de diciembre de 2026" : "Effective December 20, 2026"}
        </time>
        {page === "privacy" ? <Privacy es={es} /> : <Terms es={es} />}
        <h2>{es ? "Contacto" : "Contact"}</h2>
        <p>
          {es
            ? "Si tienes preguntas o quieres consultar, corregir o eliminar tus datos, escribe a "
            : "For questions or to request access, corrections or deletion of your data, email "}
          <a href={`mailto:${support}`}>{support}</a>.
        </p>
        <p>{page === "privacy" ? <a href="/terms">{terms}</a> : <a href="/privacy">{privacy}</a>}</p>
      </main>
    </>
  );
}

function Privacy({ es }: { es: boolean }) {
  return (
    <>
      <p>
        {es
          ? "Puedes leer subtítulos en vivo sin una cuenta. Para organizar una reunión o guardar una transcripción en tu panel, debes iniciar sesión."
          : "You can read live captions without an account. Sign in to host a meeting or save a transcript to your dashboard."}
      </p>
      <h2>{es ? "Tu cuenta e inicio de sesión con Google" : "Your account and Google sign-in"}</h2>
      <p>
        {es
          ? "Usamos Clerk para gestionar las cuentas y las sesiones. Si eliges Google, Google comparte con Clerk tu identificador, correo electrónico y datos básicos del perfil, como tu nombre y foto. Clerk los guarda con tu cuenta para identificarte, iniciar sesión y mostrar tu perfil."
          : "We use Clerk to manage accounts and sign-in sessions. If you choose Google, Google shares your account identifier, email address and basic profile information, such as your name and photo, with Clerk. Clerk stores these details with your account to identify you, sign you in and display your profile."}
      </p>
      <p>
        {es
          ? "Recording Angel usa tu identificador de Clerk para controlar el acceso a las reuniones y transcripciones que organizas o guardas. No vendemos tus datos de Google ni los usamos para publicidad. Puedes retirar el acceso desde tu "
          : "Recording Angel uses your Clerk user ID to control access to meetings and transcripts you host or save. We don’t sell your Google data or use it for advertising. You can revoke access in your "}
        <a href="https://myaccount.google.com/connections">{es ? "cuenta de Google" : "Google Account"}</a>.
        {es
          ? " Esto no elimina tu cuenta de Recording Angel ni tus transcripciones."
          : " This doesn’t delete your Recording Angel account or transcripts."}
      </p>
      <h2>{es ? "Audio y traducción" : "Audio and translation"}</h2>
      <p>
        {es
          ? "Al transmitir, enviamos el audio del micrófono del anfitrión a xAI para transcribirlo y traducirlo. Grabamos la sesión, incluidos los silencios, para revisar el texto al terminar. Si usamos Groq en lugar de xAI, enviamos fragmentos cortos y no guardamos el audio."
          : "When a host goes live, we send microphone audio to xAI for transcription and translation. We record the session, including silence, to process the transcript again after the meeting. If we use Groq instead of xAI, we send short clips and don’t store the audio."}
      </p>
      <p>
        {es
          ? "Borramos nuestra copia del audio al guardar la transcripción final o cuando el anfitrión elimina la reunión. Si falla el procesamiento, la grabación caduca 24 horas después de la reunión. Si el servicio está desconectado, la borramos al reiniciarlo. Los proveedores aplican sus propias políticas de conservación."
          : "We delete our copy of the audio when we save the final transcript or the host deletes the meeting. If processing fails, the recording expires 24 hours after the meeting ends. If the service is offline, we delete it on restart. Providers have their own retention policies."}
      </p>
      <h2>{es ? "Quién puede leer la transcripción" : "Who can read the transcript"}</h2>
      <p>
        {es
          ? "Cualquier persona con el código o enlace puede leer la reunión en vivo. Quien inicie sesión y guarde el texto durante la reunión podrá leerlo después. El anfitrión puede compartir un enlace de lectura y revocarlo. Revocarlo no quita el acceso a quienes ya guardaron la transcripción."
          : "Anyone with the code or link can read live captions. Listeners who sign in and save the transcript during the meeting can read it afterward. The host can share a read-only link and revoke it later. Revoking a link doesn’t remove access for people who saved the transcript."}
      </p>
      <p>
        {es
          ? "Conservamos el nombre de la reunión, los idiomas, el texto, las traducciones y los permisos hasta que el anfitrión elimina la transcripción desde su panel. Esto no borra las copias que otras personas hayan hecho fuera del servicio."
          : "We keep the meeting name, languages, text, translations and access records until the host deletes the transcript from their dashboard. Deletion can’t remove copies people made outside the service."}
      </p>
      <h2>{es ? "Datos técnicos" : "Technical data"}</h2>
      <p>
        {es
          ? "Usamos cookies para mantener tu sesión y almacenamiento del navegador para recordar tus preferencias y reanudar reuniones. Nuestros proveedores de alojamiento y autenticación pueden procesar direcciones IP, datos del dispositivo y registros de solicitudes para prestar y proteger el servicio."
          : "We use cookies to keep you signed in and browser storage to remember preferences and resume meetings. Our hosting and authentication providers may process IP addresses, device details and request logs to run and protect the service."}
      </p>
    </>
  );
}

function Terms({ es }: { es: boolean }) {
  return (
    <>
      <p>
        {es
          ? "Al usar Recording Angel para organizar una reunión, leer subtítulos o guardar una transcripción, aceptas estos términos."
          : "By using Recording Angel to host a meeting, read captions or save a transcript, you agree to these terms."}
      </p>
      <h2>{es ? "Antes de grabar" : "Before recording"}</h2>
      <p>
        {es
          ? "Si organizas la reunión, explica cómo se grabará, transcribirá, traducirá y compartirá el audio. Obtén el permiso de todas las personas participantes antes de transmitir. Cumple las leyes aplicables y detén la grabación si alguien retira su permiso."
          : "If you host a meeting, explain how audio will be recorded, transcribed, translated and shared. Get everyone’s permission before going live. Follow applicable laws and stop recording if anyone withdraws permission."}
      </p>
      <h2>{es ? "Contenido y acceso" : "Content and access"}</h2>
      <p>
        {es
          ? "Conservas los derechos que tengas sobre tu contenido. Nos autorizas a procesarlo, almacenarlo y mostrarlo a través de nuestros proveedores para ofrecer subtítulos, traducciones y transcripciones a las personas con acceso."
          : "You keep the rights you have in your content. You authorize us and our service providers to process, store and display it to provide captions, translations and transcripts to people with access."}
      </p>
      <p>
        {es
          ? "Comparte códigos y enlaces solo con las personas autorizadas. Quien tenga el código puede leer los subtítulos en vivo. No copies ni compartas una transcripción sin permiso."
          : "Share codes and links only with the intended audience. Anyone with a session code can read the live captions. Don’t copy or share a transcript without permission."}
      </p>
      <h2>{es ? "Uso responsable" : "Responsible use"}</h2>
      <p>
        {es
          ? "Protege tu cuenta. No accedas a reuniones ajenas sin autorización, no eludas los límites de uso ni interfieras con el servicio. Podemos limitar el acceso para evitar abusos o proteger a los participantes."
          : "Keep your account secure. Don’t access meetings without authorization, bypass usage limits or disrupt the service. We may restrict access to prevent abuse or protect participants."}
      </p>
      <h2>{es ? "Precisión y disponibilidad" : "Accuracy and availability"}</h2>
      <p>
        {es
          ? "Los subtítulos y las traducciones automáticas pueden contener errores u omisiones. Confirma los detalles importantes con quien habló. Las interrupciones pueden causar retrasos o pérdidas de audio o texto. No uses Recording Angel como único registro de una reunión."
          : "Automated captions and translations can miss words or change their meaning. Confirm important details with the speaker. Interruptions can delay or lose audio or text. Don’t rely on Recording Angel as the only record of a meeting."}
      </p>
    </>
  );
}
