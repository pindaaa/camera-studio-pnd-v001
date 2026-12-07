# Camera Studio (Web / GitHub Pages)

Diretor de câmera 3D para maquetes Three.js + exportação pronta pro Google Flow (`Omni 1.2 Flash`) ou Kling Omni.

## Recursos online (sem servidor)
- **Viewport 3D + Timeline + Keyframes + Olhar do personagem + Toggles**
- **📱 Modo Câmera (VCam) para celular (iPhone / Android):**
  - Tela cheia em paisagem com **giroscópio real** + estabilizador (`Mão / Gimbal / Tripé`)
  - **Joystick de polegar** para **Andar** ou **Orbitar** na cena + pedestal (`subir / descer`) + troca de lente
  - **`+ Keyframe`** e **`● REC take`** (grava seu movimento ao vivo como keyframes suaves)
  - Botão **`🚶 Caminhar`** (Visual SLAM 6DoF via 8th Wall): usa a câmera traseira + giroscópio em segundo plano para **caminhar fisicamente pela sala** direto no Safari/Chrome do iPhone, sem instalar nenhum app!
- **Exportação 100% no navegador (`upload_flow.zip`):**
  - Renderiza `blockout_completo.mp4`, 1 MP4 H.264 por plano esticado para 4s/5s, stills início/fim, `contact_sheet.png`, `PLANO.md` e `camera-plan.json`.
- **Carregar cenas locais:** abra qualquer `scene.js` do seu computador direto no navegador sem precisar subir pro GitHub.

## Publicar no GitHub Pages
1. Crie um repositório no seu GitHub (ex.: `camera-studio`).
2. Envie o conteúdo desta pasta para a branch `main`.
3. Em **Settings → Pages → Build and deployment**, selecione **Deploy from a branch** → `main` / `(root)`.
4. Abra o link `https://<seu-usuario>.github.io/camera-studio/` no PC ou no iPhone (HTTPS automático libera o giroscópio).
