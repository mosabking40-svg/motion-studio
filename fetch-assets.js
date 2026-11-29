const fs = require('fs');
const path = require('path');
const https = require('https');

const ASSETS_DIR = path.join(__dirname, 'public', 'assets', 'plato-greece');

if (!fs.existsSync(ASSETS_DIR)) {
    fs.mkdirSync(ASSETS_DIR, { recursive: true });
}

const assets = [
    {
        name: 'plato_bust.jpg',
        url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/d/da/Plato_Pio-Clementino_Inv305.jpg/800px-Plato_Pio-Clementino_Inv305.jpg',
    },
    {
        name: 'acropolis.jpg',
        url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/d/da/The_Parthenon_in_Athens.jpg/1280px-The_Parthenon_in_Athens.jpg',
    },
    {
        name: 'sun_engraving.png',
        url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/e/e7/Sun_symbol.svg/1024px-Sun_symbol.svg.png',
    },
    {
        name: 'greek_columns.jpg',
        url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/0/04/Temple_of_Hephaestus_Athens.jpg/1280px-Temple_of_Hephaestus_Athens.jpg',
    },
    {
        name: 'roses.jpg',
        url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/0/0c/Red_Rose_with_dew_drops.jpg/1024px-Red_Rose_with_dew_drops.jpg',
    },
    {
        name: 'olive_branch.png',
        url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a5/Olive_branch.svg/1024px-Olive_branch.svg.png',
    }
];

const download = (url, dest) => {
    return new Promise((resolve, reject) => {
        const options = {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) MotionStudioBot/1.0'
            }
        };
        const file = fs.createWriteStream(dest);
        https.get(url, options, (response) => {
            if (response.statusCode === 301 || response.statusCode === 302) {
                return download(response.headers.location, dest).then(resolve).catch(reject);
            }
            response.pipe(file);
            file.on('finish', () => {
                file.close(resolve);
            });
        }).on('error', (err) => {
            fs.unlink(dest, () => { });
            reject(err.message);
        });
    });
};

async function main() {
    console.log('Downloading assets with User-Agent...');
    for (const asset of assets) {
        const dest = path.join(ASSETS_DIR, asset.name);
        // Force overwrite to fix corrupted files
        if (fs.existsSync(dest)) {
            fs.unlinkSync(dest);
        }
        try {
            await download(asset.url, dest);
            console.log(`Downloaded ${asset.name}`);
        } catch (err) {
            console.error(`Failed to download ${asset.name}: ${err}`);
        }
    }
    console.log('Done!');
}

main();
