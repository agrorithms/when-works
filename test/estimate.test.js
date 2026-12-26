import { describe, expect, it } from 'vitest'
import { estimateAttendance } from '../lib/recap'

const response = (fields) => ({
    member_id: null, confirmed: true, response_type: 'available', dates: ['2027-02-05'], includes_so: false, still_available: null, ...fields,
})

describe('estimating who came', () => {
    it('counts available members by name, and +1s and non-members as extra guests', () => {
        const responses = [
            response({ member_id: 'ana', includes_so: true }),
            response({ member_id: 'ben', dates: ['2027-02-06'] }),
            response({ member_id: 'cal', confirmed: false }),
            response({ includes_so: true }),
        ]
        expect(estimateAttendance(responses, '2027-02-05')).toEqual({ attendedMemberIds: ['ana'], extraGuests: 3 })
        expect(estimateAttendance(responses, '2027-02-06')).toEqual({ attendedMemberIds: ['ben'], extraGuests: 0 })
    })

    it('leaves out someone who later said they could not make it, and their +1', () => {
        const responses = [response({ member_id: 'ana', includes_so: true, still_available: false })]
        expect(estimateAttendance(responses, '2027-02-05')).toEqual({ attendedMemberIds: [], extraGuests: 0 })
    })

    it('knows nothing without a date', () => {
        expect(estimateAttendance([response({ member_id: 'ana' })], '')).toEqual({ attendedMemberIds: [], extraGuests: 0 })
    })
})
