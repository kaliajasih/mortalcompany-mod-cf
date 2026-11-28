/**
 * NRBF Parser & Serializer for Mortal Company Mobile (MS-NRBF / .NET Binary Remoting Format)
 * Pure client-side zero-dependency library.
 */

class NrbfSaveManager {
  static parse(arrayBuffer) {
    if (!arrayBuffer || arrayBuffer.byteLength < 200) {
      throw new Error("File too small to be a valid Mortal Company save.");
    }
    if (arrayBuffer.byteLength > 10 * 1024 * 1024) {
      throw new Error("File exceeds maximum allowed size (10 MB).");
    }

    const view = new DataView(arrayBuffer);
    const u8 = new Uint8Array(arrayBuffer);

    // Verify MS-NRBF header
    if (u8[0] !== 0x00 || u8[1] !== 0x01 || u8[2] !== 0x00 || u8[3] !== 0x00) {
      throw new Error("Invalid MS-NRBF binary header. Please ensure you upload the unmodified save file.");
    }

    // Search for GameData header pattern
    let p = 0;
    let foundGameData = false;
    for (let i = 0; i < Math.min(u8.length - 20, 300); i++) {
      if (u8[i] === 0x47 && u8[i+1] === 0x61 && u8[i+2] === 0x6D && u8[i+3] === 0x65 && 
          u8[i+4] === 0x44 && u8[i+5] === 0x61 && u8[i+6] === 0x74 && u8[i+7] === 0x61) {
        foundGameData = true;
        break;
      }
    }

    if (!foundGameData) {
      throw new Error("GameData record not found in save file.");
    }

    // Search for the end of header and start of integer fields
    // Structure: ... [0x01, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00] followed by 5 x Int32 values:
    // collectedQuota, targetQuota, remainingDays, targetPlanet, shopMoney
    let offset = -1;
    for (let i = 100; i < Math.min(u8.length - 40, 500); i++) {
      if (u8[i] === 0x01 && u8[i+1] === 0x01 && u8[i+2] === 0x08 && u8[i+3] === 0x02 &&
          u8[i+4] === 0x00 && u8[i+5] === 0x00 && u8[i+6] === 0x00) {
        offset = i + 7;
        break;
      }
    }

    if (offset === -1) {
      // Fallback relative position
      offset = 217;
    }

    const collectedQuota = view.getInt32(offset, true); offset += 4;
    const targetQuota = view.getInt32(offset, true); offset += 4;
    const remainingDays = view.getInt32(offset, true); offset += 4;
    const targetPlanet = view.getInt32(offset, true); offset += 4;
    const shopMoney = view.getInt32(offset, true); offset += 4;

    // Read SaveDate string
    // Format: 0x06 (String), 4-byte ObjectId, 1-byte length, then chars
    let saveDate = "15.11.2026 14:49";
    if (offset < u8.length && u8[offset] === 0x06) {
      offset += 1 + 4;
      if (offset < u8.length) {
        const strLen = u8[offset++];
        if (strLen > 0 && offset + strLen <= u8.length && strLen < 128) {
          let str = "";
          for (let s = 0; s < strLen; s++) str += String.fromCharCode(u8[offset++]);
          saveDate = str;
        }
      }
    }

    // Skip MemberReferences to objects
    // Look for Object 4: ItemsPositions (RecordType 0x07 BinaryArray)
    let posOffset = -1;
    let itemCount = 0;
    for (let i = offset; i < u8.length - 20; i++) {
      if (u8[i] === 0x07 && u8[i+1] === 0x04 && u8[i+2] === 0x00 && u8[i+3] === 0x00 && u8[i+4] === 0x00) {
        // BinaryArrayTypeEnum (1 byte at i+5)
        // Rank (4 bytes at i+6)
        // Length 1 = count (4 bytes at i+10)
        // Length 2 = dims (4 bytes at i+14)
        const rank = view.getInt32(i + 6, true);
        const count = view.getInt32(i + 10, true);
        const dims = view.getInt32(i + 14, true);
        if (dims === 3 && count >= 0 && count < 5000) {
          posOffset = i + 20; // 0x07 (1) + ObjId (4) + TypeEnum (1) + Rank (4) + Len1 (4) + Len2 (4) + PrimType (2)
          itemCount = count;
          break;
        }
      }
    }

    const items = [];
    if (posOffset !== -1 && itemCount > 0) {
      let curP = posOffset;
      const positions = [];
      for (let j = 0; j < itemCount; j++) {
        if (curP + 12 > view.byteLength) break;
        const x = view.getFloat32(curP, true); curP += 4;
        const y = view.getFloat32(curP, true); curP += 4;
        const z = view.getFloat32(curP, true); curP += 4;
        positions.push({ x, y, z });
      }

      // Next is Object 5: ItemsRotations
      const rotations = [];
      let rotFound = false;
      for (let i = curP; i < Math.min(curP + 300, u8.length - 10); i++) {
        if (u8[i] === 0x07 && u8[i+1] === 0x05 && u8[i+2] === 0x00 && u8[i+3] === 0x00 && u8[i+4] === 0x00) {
          curP = i + 20;
          rotFound = true;
          break;
        }
      }

      if (rotFound) {
        for (let j = 0; j < itemCount; j++) {
          if (curP + 12 > view.byteLength) break;
          const rx = view.getFloat32(curP, true); curP += 4;
          const ry = view.getFloat32(curP, true); curP += 4;
          const rz = view.getFloat32(curP, true); curP += 4;
          rotations.push({ rx, ry, rz });
        }
      }

      // Next is Object 6: ItemsNames (ArrayOfObjectWithMap / ArraySingleString)
      const names = [];
      let nameFound = false;
      for (let i = curP; i < Math.min(curP + 300, u8.length - 10); i++) {
        if (u8[i] === 0x11 && u8[i+1] === 0x06 && u8[i+2] === 0x00 && u8[i+3] === 0x00 && u8[i+4] === 0x00) {
          curP = i + 9;
          nameFound = true;
          break;
        }
      }

      if (nameFound) {
        const strById = {};
        for (let j = 0; j < itemCount; j++) {
          if (curP >= u8.length) break;
          const tag = u8[curP];
          if (tag === 0x06) {
            const strObjId = view.getUint32(curP + 1, true);
            curP += 5; // skip 0x06 and 4-byte ID
            if (curP >= u8.length) break;
            const nlen = u8[curP++];
            let nstr = "";
            for (let c = 0; c < nlen && curP < u8.length; c++) nstr += String.fromCharCode(u8[curP++]);
            const clean = nstr.replace(/[^a-zA-Z0-9 _-]/g, '').trim();
            strById[strObjId] = clean;
            names.push(clean);
          } else if (tag === 0x09) {
            // MemberReference: .NET BinaryFormatter deduplicates identical strings
            const refId = view.getUint32(curP + 1, true);
            curP += 5;
            names.push(strById[refId] || "CANDY");
          } else if (tag === 0x0A) {
            // ObjectNull
            curP += 1;
            names.push("CANDY");
          } else {
            curP += 1;
            names.push("CANDY");
          }
        }
      }

      for (let k = 0; k < itemCount; k++) {
        const p = positions[k] || { x: 37.50, y: 21.45, z: 29.20 };
        const r = rotations[k] || { rx: 0, ry: 0, rz: 0 };
        const n = names[k] || "CANDY";
        items.push({
          id: k,
          name: n,
          x: p.x,
          y: p.y,
          z: p.z,
          rx: r.rx,
          ry: r.ry,
          rz: r.rz
        });
      }
    }

    // Parse Object 7 (LastConsumableOrder) if present and not legacy-corrupted teleporter array
    const lastConsumableOrder = [];
    for (let i = Math.max(0, offset); i < u8.length - 10; i++) {
      if (u8[i] === 0x11 && u8[i+1] === 0x07 && u8[i+2] === 0x00 && u8[i+3] === 0x00 && u8[i+4] === 0x00) {
        const orderCount = view.getUint32(i + 5, true);
        if (orderCount > 0 && orderCount < 100) {
          let op = i + 9;
          for (let j = 0; j < orderCount && op < u8.length; j++) {
            if (u8[op] === 0x06) {
              op += 5;
              const len = u8[op++];
              let s = "";
              for (let c = 0; c < len && op < u8.length; c++) s += String.fromCharCode(u8[op++]);
              if (s && !s.includes("Teleport")) lastConsumableOrder.push(s);
            } else if (u8[op] === 0x09) {
              op += 5;
            } else {
              break;
            }
          }
        }
        break;
      }
    }

    // Detect unlocked upgrades in save
    let hasTeleporter = false;
    let hasInverse = false;
    for (let i = 0; i < u8.length - 15; i++) {
      if (u8[i] === 0x49 && u8[i+1] === 0x4E && u8[i+2] === 0x56 && u8[i+3] === 0x45) hasInverse = true; // INVE
      if (u8[i] === 0x54 && u8[i+1] === 0x45 && u8[i+2] === 0x4C && u8[i+3] === 0x45 && u8[i+4] === 0x50) hasTeleporter = true; // TELEP
    }

    return {
      shopMoney: isNaN(shopMoney) ? 190 : shopMoney,
      collectedQuota: isNaN(collectedQuota) ? 0 : collectedQuota,
      targetQuota: isNaN(targetQuota) ? 247 : targetQuota,
      remainingDays: isNaN(remainingDays) ? 2 : remainingDays,
      targetPlanet: isNaN(targetPlanet) ? 6 : targetPlanet,
      hasTeleporter: hasTeleporter,
      hasInverse: hasInverse,
      saveDate: saveDate,
      lastConsumableOrder: lastConsumableOrder,
      items: items
    };
  }

  static serialize(saveData, options = {}) {
    const items = saveData.items || [];
    const count = items.length;
    const hasTeleporter = !!options.hasTeleporter;
    const hasInverse = !!options.hasInverse;
    const lastOrder = Array.isArray(saveData.lastConsumableOrder) ? saveData.lastConsumableOrder : [];

    // Dynamically calculate exact required buffer size to prevent buffer overflow
    let totalNameBytes = 0;
    for (let it of items) {
      totalNameBytes += 6 + (it.name || 'CANDY').length;
    }
    for (let ord of lastOrder) {
      totalNameBytes += 6 + String(ord).length;
    }
    const bufferSize = Math.max(16384, 10000 + count * 40 + totalNameBytes);
    const buffer = new ArrayBuffer(bufferSize);
    const view = new DataView(buffer);
    const u8 = new Uint8Array(buffer);
    let p = 0;

    const headerBytes = [
      0x00, 0x01, 0x00, 0x00, 0x00, 0xFF, 0xFF, 0xFF, 0xFF, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 
      0x00, 0x0C, 0x02, 0x00, 0x00, 0x00, 0x46, 0x41, 0x73, 0x73, 0x65, 0x6D, 0x62, 0x6C, 0x79, 0x2D, 
      0x43, 0x53, 0x68, 0x61, 0x72, 0x70, 0x2C, 0x20, 0x56, 0x65, 0x72, 0x73, 0x69, 0x6F, 0x6E, 0x3D, 
      0x30, 0x2E, 0x30, 0x2E, 0x30, 0x2E, 0x30, 0x2C, 0x20, 0x43, 0x75, 0x6C, 0x74, 0x75, 0x72, 0x65, 
      0x3D, 0x6E, 0x65, 0x75, 0x74, 0x72, 0x61, 0x6C, 0x2C, 0x20, 0x50, 0x75, 0x62, 0x6C, 0x69, 0x63, 
      0x4B, 0x65, 0x79, 0x54, 0x6F, 0x6B, 0x65, 0x6E, 0x3D, 0x6E, 0x75, 0x6C, 0x6C, 0x05, 0x01, 0x00, 
      0x00, 0x00, 0x08, 0x47, 0x61, 0x6D, 0x65, 0x44, 0x61, 0x74, 0x61, 0x0E, 0x00, 0x00, 0x00, 0x0E, 
      0x43, 0x6F, 0x6C, 0x6C, 0x65, 0x63, 0x74, 0x65, 0x64, 0x51, 0x75, 0x6F, 0x74, 0x61, 0x0B, 0x54, 
      0x61, 0x72, 0x67, 0x65, 0x74, 0x51, 0x75, 0x6F, 0x74, 0x61, 0x0D, 0x52, 0x65, 0x6D, 0x61, 0x69, 
      0x6E, 0x69, 0x6E, 0x67, 0x44, 0x61, 0x79, 0x73, 0x0C, 0x54, 0x61, 0x72, 0x67, 0x65, 0x74, 0x50, 
      0x6C, 0x61, 0x6E, 0x65, 0x74, 0x09, 0x53, 0x68, 0x6F, 0x70, 0x4D, 0x6F, 0x6E, 0x65, 0x79, 0x08, 
      0x53, 0x61, 0x76, 0x65, 0x44, 0x61, 0x74, 0x65, 0x0E, 0x49, 0x74, 0x65, 0x6D, 0x73, 0x50, 0x6F, 
      0x73, 0x69, 0x74, 0x69, 0x6F, 0x6E, 0x73, 0x0E, 0x49, 0x74, 0x65, 0x6D, 0x73, 0x52, 0x6F, 0x74, 
      0x61, 0x74, 0x69, 0x6F, 0x6E, 0x73, 0x0A, 0x49, 0x74, 0x65, 0x6D, 0x73, 0x4E, 0x61, 0x6D, 0x65, 
      0x73, 0x13, 0x4C, 0x61, 0x73, 0x74, 0x43, 0x6F, 0x6E, 0x73, 0x75, 0x6D, 0x61, 0x62, 0x6C, 0x65, 
      0x4F, 0x72, 0x64, 0x65, 0x72, 0x17, 0x4E, 0x6F, 0x6E, 0x43, 0x6F, 0x6E, 0x73, 0x75, 0x6D, 0x61, 
      0x62, 0x6C, 0x65, 0x49, 0x74, 0x65, 0x6D, 0x73, 0x4E, 0x61, 0x6D, 0x65, 0x73, 0x1B, 0x4E, 0x6F, 
      0x6E, 0x43, 0x6F, 0x6E, 0x73, 0x75, 0x6D, 0x61, 0x62, 0x6C, 0x65, 0x49, 0x74, 0x65, 0x6D, 0x73, 
      0x48, 0x69, 0x64, 0x65, 0x56, 0x61, 0x6C, 0x75, 0x65, 0x10, 0x53, 0x79, 0x6E, 0x63, 0x45, 0x76, 
      0x65, 0x6E, 0x74, 0x73, 0x53, 0x74, 0x61, 0x74, 0x65, 0x73, 0x17, 0x42, 0x6F, 0x64, 0x79, 0x73, 
      0x53, 0x6F, 0x6C, 0x64, 0x49, 0x64, 0x73, 0x49, 0x6E, 0x54, 0x68, 0x69, 0x73, 0x51, 0x75, 0x6F, 
      0x74, 0x61, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x03, 0x03, 0x06, 0x06, 0x06, 0x07, 0x07, 0x07, 
      0x08, 0x08, 0x08, 0x08, 0x08, 0x10, 0x53, 0x79, 0x73, 0x74, 0x65, 0x6D, 0x2E, 0x53, 0x69, 0x6E, 
      0x67, 0x6C, 0x65, 0x5B, 0x2C, 0x5D, 0x10, 0x53, 0x79, 0x73, 0x74, 0x65, 0x6D, 0x2E, 0x53, 0x69, 
      0x6E, 0x67, 0x6C, 0x65, 0x5B, 0x2C, 0x5D, 0x01, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00
    ];
    u8.set(headerBytes, p);
    p += headerBytes.length;

    view.setInt32(p, saveData.collectedQuota || 0, true); p += 4;
    view.setInt32(p, saveData.targetQuota || 247, true); p += 4;
    view.setInt32(p, saveData.remainingDays !== undefined ? saveData.remainingDays : 2, true); p += 4;
    view.setInt32(p, saveData.targetPlanet || 6, true); p += 4;
    view.setInt32(p, saveData.shopMoney || 0, true); p += 4;

    // Field 6: SaveDate (BinaryObjectString, ObjId 3)
    u8[p++] = 0x06;
    view.setUint32(p, 3, true); p += 4;
    const dateStr = saveData.saveDate || "15.11.2026  14.49";
    u8[p++] = dateStr.length;
    for (let i = 0; i < dateStr.length; i++) u8[p++] = dateStr.charCodeAt(i);

    // Fields 7..14: 8 MemberReferences -> exact ObjIds 4..11 matching GameData schema
    // 4: ItemsPositions (Single[,])
    // 5: ItemsRotations (Single[,])
    // 6: ItemsNames (String[])
    // 7: LastConsumableOrder (String[])
    // 8: NonConsumableItemsNames (String[])
    // 9: NonConsumableItemsHideValue (Boolean[])
    // 10: SyncEventsStates (Boolean[])
    // 11: BodysSoldIdsInThisQuota (Int32[])
    for (let id = 4; id <= 11; id++) {
      u8[p++] = 0x09;
      view.setUint32(p, id, true); p += 4;
    }

    // Object 4: ItemsPositions (BinaryArray Rectangular Single[count, 3])
    u8[p++] = 0x07;
    view.setUint32(p, 4, true); p += 4;
    u8[p++] = 0x02;
    view.setUint32(p, 2, true); p += 4;
    view.setUint32(p, count, true); p += 4;
    view.setUint32(p, 3, true); p += 4;
    u8[p++] = 0x00;
    u8[p++] = 0x0B;
    for (let it of items) {
      view.setFloat32(p, it.x, true); p += 4;
      view.setFloat32(p, it.y, true); p += 4;
      view.setFloat32(p, it.z, true); p += 4;
    }

    // Object 5: ItemsRotations (BinaryArray Rectangular Single[count, 3])
    u8[p++] = 0x07;
    view.setUint32(p, 5, true); p += 4;
    u8[p++] = 0x02;
    view.setUint32(p, 2, true); p += 4;
    view.setUint32(p, count, true); p += 4;
    view.setUint32(p, 3, true); p += 4;
    u8[p++] = 0x00;
    u8[p++] = 0x0B;
    for (let it of items) {
      view.setFloat32(p, it.rx || 0, true); p += 4;
      view.setFloat32(p, it.ry || 0, true); p += 4;
      view.setFloat32(p, it.rz || 0, true); p += 4;
    }

    // Object 6: ItemsNames (ArraySingleString)
    // String element ObjectIds start at 12 (0x0C) so they never collide with Objects 4..11
    u8[p++] = 0x11;
    view.setUint32(p, 6, true); p += 4;
    view.setUint32(p, count, true); p += 4;

    let nextObjId = 12;
    for (let it of items) {
      u8[p++] = 0x06;
      view.setUint32(p, nextObjId++, true); p += 4;
      const n = it.name || "CANDY";
      u8[p++] = n.length;
      for (let c = 0; c < n.length; c++) u8[p++] = n.charCodeAt(c);
    }

    // Object 7: LastConsumableOrder (ArraySingleString)
    u8[p++] = 0x11;
    view.setUint32(p, 7, true); p += 4;
    view.setUint32(p, lastOrder.length, true); p += 4;
    for (let ord of lastOrder) {
      const s = String(ord);
      u8[p++] = 0x06;
      view.setUint32(p, nextObjId++, true); p += 4;
      u8[p++] = s.length;
      for (let c = 0; c < s.length; c++) u8[p++] = s.charCodeAt(c);
    }

    // Object 8: NonConsumableItemsNames (ArraySingleString)
    const upgrades = [];
    if (hasTeleporter) upgrades.push("Regular Teleport");
    if (hasInverse) upgrades.push("Inverse Teleport");

    u8[p++] = 0x11;
    view.setUint32(p, 8, true); p += 4;
    view.setUint32(p, upgrades.length, true); p += 4;
    for (let upg of upgrades) {
      u8[p++] = 0x06;
      view.setUint32(p, nextObjId++, true); p += 4;
      u8[p++] = upg.length;
      for (let c = 0; c < upg.length; c++) u8[p++] = upg.charCodeAt(c);
    }

    // Object 9: NonConsumableItemsHideValue (ArraySinglePrimitive Boolean)
    u8[p++] = 0x0F;
    view.setUint32(p, 9, true); p += 4;
    view.setUint32(p, upgrades.length, true); p += 4;
    u8[p++] = 0x01;
    for (let i = 0; i < upgrades.length; i++) u8[p++] = 0x00;

    // Object 10: SyncEventsStates (ArraySinglePrimitive Boolean[3])
    u8[p++] = 0x0F;
    view.setUint32(p, 10, true); p += 4;
    view.setUint32(p, 3, true); p += 4;
    u8[p++] = 0x01;
    u8[p++] = hasTeleporter ? 0x01 : 0x00;
    u8[p++] = hasInverse ? 0x01 : 0x00;
    u8[p++] = 0x01;

    // Object 11: BodysSoldIdsInThisQuota (ArraySinglePrimitive Int32[0])
    u8[p++] = 0x0F;
    view.setUint32(p, 11, true); p += 4;
    view.setUint32(p, 0, true); p += 4;
    u8[p++] = 0x08;

    // MessageEnd
    u8[p++] = 0x0B;

    return new Blob([buffer.slice(0, p)], { type: 'application/octet-stream' });
  }
}

window.NrbfSaveManager = NrbfSaveManager;
