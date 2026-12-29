# Le Meurtre du Week-end

Une murder party où chacun joue sur son téléphone, avec un simple lien : ni compte, ni installation.

L'organisateur colle son enquête (ou prend celle de démonstration), envoie le lien, et son téléphone mène la partie.

- `app.js`, `contenu.js`, `index.html` : le jeu.
- `relais.js` : l'échange entre les téléphones. Les messages passent par deux relais MQTT publics (EMQX et HiveMQ) et sont chiffrés ; la clé n'est que dans le lien d'invitation. Il n'y a pas de serveur ni de base de données.
- `mqtt.min.js` : [MQTT.js](https://github.com/mqttjs/MQTT.js) 5.18.1, licence MIT (`mqtt.LICENCE.txt`).
