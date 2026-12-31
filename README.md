# WhatsApp MCP (lecture seule)

Projet non officiel, sans lien avec WhatsApp, Meta ou Anthropic.

Donne à Claude un accès en lecture seule à vos messages WhatsApp, via Cloudflare Tunnel + Access.

Claude -> Cloudflare (Access + règle IP) -> tunnel sortant -> `whatsapp-mcp` -> base SQLite.
Aucun port ouvert chez vous, aucun `ports:` dans le compose.

## À savoir avant
- Pont **non officiel** (bibliothèque Baileys) : WhatsApp peut restreindre ou bannir le compte.
- "Lecture seule" vient de ce code (aucun outil d'envoi). La session stockée dans le volume
  `data` donne, elle, un accès complet au compte : protégez la VM, Coolify et les sauvegardes.
- La base des messages n'est pas chiffrée.
- Les messages consultés par Claude passent par Anthropic et Cloudflare peut voir le trafic.
- Un message reçu peut contenir des instructions piégées destinées à l'IA. Évitez "Toujours autoriser"
  sur les outils qui envoient ou suppriment (mail, etc.).

## 1. VM et Coolify
VM Debian sur Proxmox, puis Coolify (https://coolify.io/docs). Sécurisez l'accès au tableau de bord.

## 2. Cloudflare (Zero Trust)
1. **Networks > Tunnels** : créer un tunnel "whatsapp", copier son jeton (`TUNNEL_TOKEN`).
   Ajouter un nom d'hôte public `whatsapp.votredomaine` -> service `http://whatsapp-mcp:3000`.
2. **Access controls > Applications** : application **Self-hosted** sur `whatsapp.votredomaine`
   (pas un "MCP server portal").
   - Politique *Allow* : uniquement votre adresse e-mail.
   - Advanced settings > **Managed OAuth** : activé. Redirect URIs autorisées :
     `https://claude.ai/api/mcp/auth_callback` et `https://claude.com/api/mcp/auth_callback`
   - Copier l'**AUD tag** (`CF_ACCESS_AUD`). Le domaine d'équipe est `CF_TEAM_DOMAIN`.
3. Sur le domaine : **Security > WAF > Custom rules**, action *Block* :

       (http.host eq "whatsapp.votredomaine" and http.request.uri.path eq "/mcp"
        and not ip.src in {160.79.104.0/21 153.61.208.0/20})

   Seul `/mcp` est filtré : la page de connexion doit rester ouverte à votre navigateur.
   Vérifiez les plages : https://platform.claude.com/docs/en/api/ip-addresses

## 3. Déploiement Coolify
1. Utiliser ce dépôt. Les secrets vont dans les variables de Coolify, jamais dans Git.
2. Coolify : New resource > dépôt Git > Build pack **Docker Compose** (`compose.yaml`).
3. Remplir les variables (voir `.env.example`). N'attribuez **aucun domaine** dans Coolify.
4. Déployer.

Sans Coolify : `cp .env.example .env`, remplir, puis `docker compose up -d --build`.

## 4. Lier WhatsApp
Ouvrir les logs de `whatsapp-mcp`.
- QR : WhatsApp > Appareils connectés > Connecter un appareil.
- QR illisible : définir `PAIRING_NUMBER`, redéployer, puis "Lier avec le numéro de téléphone".

L'historique arrive en plusieurs fois et peut être partiel.

## 5. Claude
Aucune clé API Anthropic : le connecteur s'ajoute à votre compte Claude et utilise votre abonnement (Pro, par
exemple) et ses limites.

Réglages > Connecteurs > Ajouter un connecteur personnalisé : `https://whatsapp.votredomaine/mcp`,
puis se connecter avec votre e-mail.

Vérification : ouvrir `https://whatsapp.votredomaine/mcp` depuis chez vous doit être bloqué.

## 6. Rappel quotidien
Demandez à Claude : « Crée une tâche chaque matin à 8 h 30 : avec WhatsApp, résume mes notes,
liste ce que je voulais tester et les personnes qui attendent ma réponse. »

Limite : une réaction emoji de votre part ne compte pas comme une réponse.

## Dépannage
- **Session fermée** : supprimer le dossier `auth` du volume `data`, redéployer, relier.
- **Claude ne se connecte pas** : vérifier Managed OAuth, les redirect URIs, l'AUD ; regarder
  Security > Events (la protection anti-robots peut bloquer Anthropic).
- **Couper l'accès** : WhatsApp > Appareils connectés > déconnecter l'appareil.

## Crédits
- **Chifuyu** : projet
- [Baileys](https://github.com/WhiskeySockets/Baileys) : connexion à WhatsApp

## Licence
[Tous droits réservés, avec permissions](LICENSE) : vous pouvez utiliser le projet pour vous, le partager tel quel et
proposer des modifications par pull request. **Publier une version modifiée, reprendre une fonctionnalité à partir du
code ou en faire un usage commercial demande l'accord écrit de Chifuyu.**

## Organisation

| Fichier | Rôle |
|---|---|
| `src/index.js` | Démarrage |
| `src/app.js` | Outils MCP et contrôle d'accès |
| `src/whatsapp.js` | Connexion à WhatsApp, en réception seulement |
| `src/ingest.js` | Tri des messages reçus avant stockage |
| `src/db.js` | Base SQLite et recherches |
| `compose.yaml` | Serveur et tunnel Cloudflare |
