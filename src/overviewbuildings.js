// This is a content script.  It runs on overview_buildings.php.

// From other files
var Overview, Options;

// Global used here XXX K you were right, Universe shouldn't be an object.
var universe = Universe.fromDocument( document );

// Start the ball.
setup();

// End of content script execution

function setup() {
	var ownEntries, overview;

	// Fetch the universe list, we need it for both the Overview component
	// and to update the user's own buildings.
	chrome.storage.sync.get( [ universe.key, 'BookkeeperOptions' ], onHaveUniverseListData );

	function onHaveUniverseListData( data ) {
		Options = data[ 'BookkeeperOptions' ];
		if ( !Options ) {
			Options = {};
			Options[ universe.key + 'enableOwnBuildings' ] = false;
		}
		var universeList = data[ universe.key ] || [];
		if ( Options[ universe.key + 'enableOwnBuildings' ] ) {
			ownEntries = parseOwnBuildings();
		} else {
			ownEntries = [];
		}
		addOwnBuildings(
			universeList, ownEntries, onOwnBuildingsAdded );
	}

	function onOwnBuildingsAdded( universeList ) {
		overview = new Overview( universe.key, document );

		if ( Options[ 'enablePSB' ] ) {
			overview.configure( universeList );
			overviewsb = new Overview( universe.key, document, { psbFlag : true } );
			overviewsb.configure( universeList, onReady );
		} else {
			overview.configure( universeList, onReady );
		}
	}

	function onReady() {
		var anchor, h1, img;

		anchor = document.evaluate(
			'//h1', document, null,
			XPathResult.FIRST_ORDERED_NODE_TYPE,
			null).singleNodeValue;

		h1 = document.createElement( 'h1' );
		h1.className = 'bookkeeper';
		img = document.createElement( 'img' );
		img.src = chrome.runtime.getURL( 'icons/24.png' );
		img.title = 'Pardus Bookkeeper';
		h1.appendChild( img );
		h1.appendChild( document.createTextNode('Bookkeeping') );

		anchor.parentNode.insertBefore( h1, anchor );
		anchor.parentNode.insertBefore( overview.container, anchor );

		if ( Options[ 'enablePSB' ] && overviewsb.sorTable.items.length > 0) {
			h1 = document.createElement( 'h1' );
			h1.className = 'bookkeeper';
			img = document.createElement( 'img' );
			img.src = chrome.runtime.getURL( 'icons/24.png' );
			img.title = 'Pardus Bookkeeper';
			h1.appendChild( img );
			h1.appendChild( document.createTextNode('Planets and starbases') );
			anchor.parentNode.insertBefore( h1, anchor );
			anchor.parentNode.insertBefore( overviewsb.container, anchor );
		}
	}
}

// Take the tbody of the table under "Your buildings", extract the headings in
// the first row, validate that it has all the columns we expect. Return an
// object whose properties are the column names, and each contains the
// corresponding column number. If the table does not contain the expected
// columns, log a warning to the console and return null.
function createBuildingTableColumnCatalog(tbody) {
    const catalog = {};
    let n = 0, th;
    const i = document.evaluate('tr[position() = 1]/th', tbody, null,
        XPathResult.ORDERED_NODE_ITERATOR_TYPE, null);
    while ((th = i.iterateNext()) !== null) {
        let label = th.textContent.trim();
        // There are two "production" columns. Seriously, go see for yourself.
        // This mickey mouse game, man.
        if (catalog.hasOwnProperty(label))
            label = `${label}2`;
        catalog[label] = n;
        n++;
    }

    // Sanity check: see if the table has all the columns we expect. If it
    // doesn't, we won't even try to make sense of this page.
    const names = [
        'Building',
        'Position',
        'Production',
        'Upkeep',
        'Production2',
        'Commodities',
        'Info'
    ];
    for (const name of names) {
        if (!catalog.hasOwnProperty(name)) {
            console.warn(`The "Your buildings" table doesn't seem to contain column "${name}", can't scan own buildings`);
            return null;
        }
    }

    return catalog;
}

// Fetch the state of your own buildings. If the page can't be parsed, for
// whatever reason, log a warning and return an empty array ("no own buildings")
// so we don't break the extension.
function parseOwnBuildings() {

    // Find the buildings table. It'll be the one with at least 11 columns, with
    // headers for "Position" and "Upkeep" (among others). We'll get the tbody
    // of that table for ease of access to the rows.
    const tbody = document.evaluate('\
//table/tbody[tr[position() = 1 and count(th) >= 11 \
and th[normalize-space(text()) = "Position"] \
and th[normalize-space(text()) = "Upkeep"]]]',
        document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null
    ).singleNodeValue;
    if (tbody === null) {
        console.warn('Unable to find the table of your own buildings');
        return [];
    }

    const catalog = createBuildingTableColumnCatalog(tbody);
    if (catalog === null)
        return [];

	// Now parse the rows
    let entries = [], row;
	const rows = document.evaluate('tr[position() > 1]', tbody, null,
		XPathResult.UNORDERED_NODE_ITERATOR_TYPE, null);
	while ((row = rows.iterateNext()) !== null) {
		const entry = parseBuildingRow(catalog, row);
		if (entry !== null)
			entries.push(entry);
	}

	return entries;
}

function parseBuildingRow(catalog, tr) {
	const r = {};
    const xpr = document.evaluate('td', tr, null,
        XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);

	// Get type and loc from column "Building"
    {
        const td = xpr.snapshotItem(catalog['Building']);
        const a = document.evaluate('a', td, null,
            XPathResult.ANY_UNORDERED_NODE_TYPE, null).singleNodeValue;
        if (a === null)
            return null;
        const m = /building_trade_settings\.php\?object=(\d+)/.exec(a.href);
        if (!m)
            return null;
        r.loc = parseInt(m[1]);
        r.typeId = Building.getTypeId(a.textContent.trim());
        // No MOs yet (type 17)
        if (r.typeId === undefined || r.typeId === 17)
            return null;
    }

	// Position
    {
        const td = xpr.snapshotItem(catalog['Position']);
        const m = /(.*): \d+,\d/.exec(td.textContent);
        if (!m)
            return null;
        r.sectorId = Sector.getId(m[1]);
        if (!r.sectorId)
            return null;
    }

	// level from column "Production" (the first one)
    {
        const td = xpr.snapshotItem(catalog['Production']);
        r.level = parseInt(td.textContent);
        if (isNaN(r.level))
            r.level = undefined;
    }

	r.upkeep = parseCommodities(xpr.snapshotItem(catalog['Upkeep']));
	r.production = parseCommodities(xpr.snapshotItem(catalog['Production2']));
	r.amount = parseCommodities(xpr.snapshotItem(catalog['Upkeep stock']));

    // Merge amount with data from column "Commodities"
    {
        const td = xpr.snapshotItem(catalog['Commodities']);
        const xamount = parseCommodities(td);
        for (const key in xamount) {
            // If you have e.g. energy in a building, not as upkeep but rather
            // as commodities (e.g. you're in the middle of a building upgrade,
            // using energy for construction), then that's not available for
            // production. So don't add anything mentioned in upkeep.
            //
            // Otherwise, any commodities stored that are not in res_upkeep, are
            // junk stored by the building owner, not relevant to trade, so
            // don't add either.
            if (r.upkeep[key] === undefined && r.production[key] !== undefined)
                r.amount[key] = xamount[key];
        }
    }

	// ticks left from column "Info"
    {
        const td = xpr.snapshotItem(catalog['Info']);
        r.ticksLeft = parseInt(td.textContent);
        if (isNaN(r.ticksLeft))
            r.ticksLeft = undefined;
    }

    return r;
}

function parseCommodities(container_td) {
	const r = [];
	const tds = document.evaluate('table/tbody/tr/td', container_td, null,
        XPathResult.UNORDERED_NODE_ITERATOR_TYPE, null);
    let td;
    while ((td = tds.iterateNext()) !== null) {
        const img = document.evaluate('.//img', td, null,
            XPathResult.ANY_UNORDERED_NODE_TYPE, null).singleNodeValue;
        if (img === null)
            continue;
		let m = /([^/]+)\.png$/.exec(img.src);
		if (!m)
			continue;
		const id = Commodities.getId(m[1]);
		if (id === undefined)
			continue;
		m = /: (\d+)/.exec(td.textContent);
		if (!m)
            continue;
        const amount = parseInt(m[1]);
        if (isNaN(amount))
            continue;
        r[id] = amount;
	}

	return r;
}

// Add the user's own buildings to storage.  This may change the universeList,
// so we want the rest of the overview stuff to wait until we're done.  So we
// take a callback.  We call before we return (or arrange for chrome to call, if
// we need to store stuff).  The callback receives the (possibly updated) list,
// so stuff above may resume.

// XXX - just thought of this... what happens if you destroy one of your
// buildings?

function addOwnBuildings( universeList, ownEntries, callback ) {
	var ownBuildingIds, updateUniverseList, storedBuildings, now;

	if ( ownEntries.length === 0 ) {
		// Bloke had only TOs or something?  Nothing to do.
		callback( universeList );
		return;
	}

	now = Building.now();
	ownBuildingIds = ownEntries.map(
		function( entry ) { return universe.key + entry.loc; } );
	chrome.storage.sync.get( ownBuildingIds, onHaveOwnBuildings );

	function onHaveOwnBuildings( buildingData ) {
		var key, building, toStore, storeData;

		storedBuildings = {};
		for ( key in buildingData ) {
			building = Building.createFromStorage(
				key, buildingData[key] );
			storedBuildings[ building.loc ] = building;
		}

		// Note makeOwnBuilding updates universeList as a side effect
		toStore = ownEntries.map( makeOwnBuilding );

		storeData = {};
		if ( updateUniverseList )
			storeData[ universe.key ] = universeList;
		toStore.forEach( function( b ) {
			storeData[ b.storageKey(universe.key) ] = b.toStorage();
		});

		chrome.storage.sync.set(
			storeData, callback.bind( null, universeList ) );
	}

	function makeOwnBuilding( entry ) {
		var building;

		// While we're scanning, update uBIds if needed.

		if ( universeList.indexOf(entry.loc) === -1 ) {
			universeList.push( entry.loc );
			updateUniverseList = true;
		}

		building = storedBuildings[ entry.loc ];

		// If the building was already stored, then keep it but update
		// the data we have here.  Otherwise create a new one.

		if ( building ) {
			building.setTime( now );
			building.setType( entry.typeId );
			building.setLevel( entry.level );
			building.setTicksLeft( entry.ticksLeft );
			updateSelling( building, entry.amount );
			updateBuying( building, entry.amount );
		}
		else {
			building = new Building(
				entry.loc, entry.sectorId, entry.typeId, now,
				'You', entry.level, entry.ticksLeft );
			if ( Building.getTypeShortName( entry.typeId ) === 'TO' ) {
				building.psb = true;
			}
		}

		return building;
	}
}

// XXX these two may need to be in building.js
// `amount` is a sparse array of commodity amounts.
function updateSelling( building, amount ) {
	if ( building.minimum.length === 0 )
		return;

	building.selling.length = 0;
	building.minimum.forEach( update );

	function update( min, id ) {
		var amt, n;
		amt = amount[ id ];
		if ( amt !== undefined ) {
			n = amt - min;
			building.selling[ id ] = n > 0 ? n : 0;
		}
	}
}

function updateBuying( building, amount ) {
	if ( building.maximum.length === 0 )
		return;

	building.buying.length = 0;
	building.maximum.forEach( update );

	function update( max, id ) {
		var amt, n;
		amt = amount[ id ];
		if ( amt !== undefined ) {
			n = max - amt;
			building.buying[ id ] = n > 0 ? n : 0;
		}
	}
}
